"""Record what a job did as spans: each try, graph step, model call and tool call, with its time, cost and error.

LangChain reports every start and end to a callback handler, so the graph itself does not know about the trace.
The spans go to public.spans. Attribute names follow the OpenTelemetry conventions for generative AI, which are
still in development: https://github.com/open-telemetry/semantic-conventions-genai (read on 2026-12-27).
They have no name for cost, so cost has a column of its own. A trace that cannot be stored never stops a run.
"""

import logging
import secrets
import time
from datetime import UTC, datetime

from langchain_core.callbacks import AsyncCallbackHandler
from langgraph.errors import GraphBubbleUp

from graph import text_of

log = logging.getLogger("desk")
AGENT = "escalation-desk"
MAX_TEXT = 1000


def short(text):
    return text if len(text) <= MAX_TEXT else f"{text[:MAX_TEXT]}… ({len(text)} characters)"


def describe(error):
    return short(f"{type(error).__name__}: {error}")


class Trace(AsyncCallbackHandler):
    """The trace of one try. All tries of a run share its trace id."""

    def __init__(self, queue, job, cost_of=None):
        self.queue, self.job, self.cost_of = queue, job, cost_of
        self.open, self.done, self.parents = {}, [], {}
        self.root = self.start("try", f"invoke_agent {AGENT}", {
            "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": AGENT, "desk.try": job["attempts"],
        })

    def start(self, key, name, attributes, parent=None):
        while parent in self.parents:  # the inner parts of LangChain are not spans, so go up to the one that is
            parent = self.parents[parent]
        span_id = secrets.token_hex(8)
        self.open[key] = {
            "span_id": span_id,
            "parent_span_id": self.open[parent]["span_id"] if parent in self.open else None if key == "try" else self.root,
            "name": name, "started_at": datetime.now(UTC).isoformat(), "clock": time.monotonic(), "attributes": attributes,
        }
        return span_id

    def end(self, key, error=None, cost_usd=None, **attributes):
        span = self.open.pop(key)
        span["ms"] = round((time.monotonic() - span.pop("clock")) * 1000)
        span["attributes"] |= attributes
        if error is not None:
            span["attributes"]["error.type"] = type(error).__name__
        self.done.append({**span, "error": None if error is None else describe(error), "cost_usd": cost_usd})

    async def finish(self, result, error=None):
        self.end("try", error, **{"desk.result": result})
        await self.save()

    async def save(self):
        """After every step, so that a crash loses the trace of one step at most."""
        spans, self.done = self.done, []
        try:
            await self.queue.record_spans(self.job["id"], spans)
        except Exception as problem:
            log.warning("the trace of job %s was not stored: %s", self.job["id"], describe(problem))

    async def on_chain_start(self, serialized, inputs, *, run_id, parent_run_id=None, metadata=None, name=None, **kwargs):
        step = (metadata or {}).get("langgraph_node")
        if name and name == step:
            self.start(run_id, step, {"desk.step": step}, parent_run_id)
        else:
            self.parents[run_id] = parent_run_id

    async def on_chain_end(self, outputs, *, run_id, **kwargs):
        if run_id in self.open:
            problems = outputs.get("problems") if isinstance(outputs, dict) else None
            self.end(run_id, **({"desk.problems": problems} if problems else {}))
            await self.save()

    async def on_chain_error(self, error, *, run_id, **kwargs):
        if run_id in self.open:
            if isinstance(error, GraphBubbleUp):  # the pause for the decision
                self.end(run_id, **{"desk.paused": True})
            else:
                self.end(run_id, error)
            await self.save()

    async def on_chat_model_start(self, serialized, messages, *, run_id, parent_run_id=None, metadata=None, **kwargs):
        about = metadata or {}
        model = about.get("ls_model_name") or "unknown"
        self.start(run_id, f"chat {model}", {
            "gen_ai.operation.name": "chat", "gen_ai.provider.name": about.get("ls_provider") or "unknown", "gen_ai.request.model": model,
        }, parent_run_id)

    async def on_llm_end(self, response, *, run_id, **kwargs):
        message = response.generations[0][0].message
        usage = message.usage_metadata or {}
        self.end(run_id, cost_usd=self.cost_of(message) if self.cost_of else None, **{
            "gen_ai.usage.input_tokens": usage.get("input_tokens"),
            "gen_ai.usage.output_tokens": usage.get("output_tokens"),
            "gen_ai.usage.cache_read.input_tokens": usage.get("input_token_details", {}).get("cache_read") or 0,
        })

    async def on_llm_error(self, error, *, run_id, **kwargs):
        self.end(run_id, error)

    async def on_tool_start(self, serialized, input_str, *, run_id, parent_run_id=None, inputs=None, **kwargs):
        tool = (serialized or {}).get("name") or "unknown"
        self.start(run_id, f"execute_tool {tool}", {
            "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": tool, "gen_ai.tool.call.arguments": inputs or input_str,
        }, parent_run_id)

    async def on_tool_end(self, output, *, run_id, **kwargs):
        self.end(run_id, **{"gen_ai.tool.call.result": short(text_of(getattr(output, "content", output)))})

    async def on_tool_error(self, error, *, run_id, **kwargs):
        self.end(run_id, error)
