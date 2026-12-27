"""The trace shows what happened in a job, and a failed trace never stops it."""

import uuid

from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda
from langgraph.checkpoint.memory import InMemorySaver

from graph import build_graph
from test_graph import TOOLS
from test_worker import JOB, FakeQueue, do_job, model, nothing_approved  # noqa: F401
from tracing import MAX_TEXT, Trace

ROOT = "invoke_agent escalation-desk"


def names(queue, attribute):
    return [span["attributes"][attribute] for span in queue.spans if attribute in span["attributes"]]


async def test_the_trace_follows_a_job_to_the_pause_and_the_write():
    queue = FakeQueue()
    graph = build_graph(model(), TOOLS, queue, InMemorySaver())
    await do_job(queue, graph)
    assert names(queue, "desk.step") == ["gather", "investigate", "use_tools", "investigate", "write_brief", "propose", "wait_for_decisions"]
    # The two first tools run at the same time, so either can end first.
    assert sorted(names(queue, "gen_ai.tool.name")[:2]) == ["get_case_context", "get_revenue_exposure"]
    assert queue.spans[-2]["attributes"]["desk.paused"]
    assert queue.spans[-1]["name"] == ROOT and queue.spans[-1]["attributes"]["desk.result"] == "waiting"
    assert not any(span["error"] for span in queue.spans)

    queue.spans.clear()
    queue.decide(0, "approved")
    await do_job(queue, graph)
    assert names(queue, "gen_ai.tool.name") == ["apply_approved_action"]
    assert queue.spans[-1]["attributes"]["desk.result"] == "done"


async def test_every_span_hangs_under_the_step_that_caused_it():
    queue = FakeQueue()
    await do_job(queue, build_graph(model(), TOOLS, queue, InMemorySaver()))
    by_id = {span["span_id"]: span for span in queue.spans}
    parents = {span["name"]: by_id[span["parent_span_id"]]["name"] for span in queue.spans if span["parent_span_id"]}
    assert parents["execute_tool get_case_context"] == "gather"
    assert parents["gather"] == ROOT
    assert [span["name"] for span in queue.spans if not span["parent_span_id"]] == [ROOT]


async def test_a_failed_job_names_the_step_and_the_reason():
    class Broken:
        async def ainvoke(self, messages):
            raise ConnectionError("the model did not answer")

    queue, fake = FakeQueue(), model()
    fake.searcher = lambda tools: Broken()
    await do_job(queue, build_graph(fake, TOOLS, queue, InMemorySaver()))
    failed = [(span["name"], span["error"]) for span in queue.spans if span["error"]]
    reason = "ConnectionError: the model did not answer"
    assert failed == [("investigate", reason), (ROOT, reason)]
    assert queue.spans[-1]["attributes"]["error.type"] == "ConnectionError"


async def test_a_trace_that_cannot_be_stored_does_not_stop_the_job():
    queue = FakeQueue()

    async def broken(job_id, spans):
        raise ConnectionError("the database is away")

    queue.record_spans = broken
    assert await do_job(queue, build_graph(model(), TOOLS, queue, InMemorySaver())) == ("waiting", None)


async def test_a_model_call_keeps_its_tokens_and_cost():
    trace = Trace(FakeQueue(), JOB, cost_of=lambda message: 0.002)
    answer = AIMessage("ok", usage_metadata={"input_tokens": 10, "output_tokens": 2, "total_tokens": 12})
    chain = GenericFakeChatModel(messages=iter([answer])) | RunnableLambda(lambda message: message)
    await chain.ainvoke("hi", {"callbacks": [trace]})
    [span] = trace.done
    assert span["cost_usd"] == 0.002 and span["parent_span_id"] == trace.root
    assert span["attributes"]["gen_ai.operation.name"] == "chat"
    assert (span["attributes"]["gen_ai.usage.input_tokens"], span["attributes"]["gen_ai.usage.output_tokens"]) == (10, 2)


async def test_long_results_are_cut():
    trace, key = Trace(FakeQueue(), JOB), uuid.uuid4()
    await trace.on_tool_start({"name": "search"}, "", run_id=key, inputs={"query": "x"})
    await trace.on_tool_end([{"type": "text", "text": "a" * 5000}], run_id=key)
    attributes = trace.done[0]["attributes"]
    assert len(attributes["gen_ai.tool.call.result"]) < MAX_TEXT + 50
    assert attributes["gen_ai.tool.call.arguments"] == {"query": "x"}
