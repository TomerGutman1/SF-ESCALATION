"""The model behind the agent: the Claude API directly, or OpenRouter as the fallback.

Both offer the same three things to the graph: a runner that may call tools, a runner that writes the brief,
and the cost of an answer in US dollars.
"""

import os

from langchain_anthropic import ChatAnthropic
from langchain_core.output_parsers import PydanticOutputParser
from langchain_core.runnables import RunnableLambda
from langchain_openai import ChatOpenAI

from brief import Brief

# US dollars per million tokens: input, 5 minute cache write, cache read, output.
# From https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-27.
# Opus is left out on purpose, because the owner does not want to pay for it. A model without a price is refused.
CLAUDE_PRICES = {
    "claude-sonnet-5-6": (2, 2.5, 0.10, 10),
    "claude-haiku-5-5": (0.10, 0.125, 0.01, 0.50),
}
HAIKU_LONG_PROMPT = 100_000
HAIKU_LONG_PRICES = (0.50, 0.625, 0.05, 2.50)


class ClaudeModel:
    def __init__(self, name, api_key):
        if name not in CLAUDE_PRICES:
            raise ValueError(f"There is no price for {name}. Known models: {', '.join(CLAUDE_PRICES)}.")
        self.name = name
        self.chat = ChatAnthropic(
            model=name,
            api_key=api_key,
            # Set here so that ANTHROPIC_BASE_URL of a surrounding Claude Code session is not used.
            base_url="https://api.anthropic.com",
            max_tokens=16000,
            effort="medium",
            timeout=180,
            max_retries=3,
        )

    def searcher(self, tools):
        return self.chat.bind_tools(tools, cache_control={"type": "ephemeral"})

    def writer(self, tools):
        # The tools stay the same as in the search, because the model's earlier thinking is only valid with them.
        schema = self.chat.with_structured_output(Brief, method="json_schema").first.kwargs["output_config"]
        bound = self.chat.bind_tools(
            tools, tool_choice={"type": "none"}, output_config=schema, cache_control={"type": "ephemeral"}
        )
        return bound | RunnableLambda(parse_brief)

    def cost_of(self, message):
        usage = message.response_metadata["usage"]
        written, read = usage.get("cache_creation_input_tokens") or 0, usage.get("cache_read_input_tokens") or 0
        prompt = usage["input_tokens"] + written + read
        long_haiku = self.name == "claude-haiku-5-5" and prompt > HAIKU_LONG_PROMPT
        prices = HAIKU_LONG_PRICES if long_haiku else CLAUDE_PRICES[self.name]
        tokens = (usage["input_tokens"], written, read, usage["output_tokens"])
        return sum(price * count for price, count in zip(prices, tokens)) / 1_000_000


def parse_brief(message):
    """The same shape that with_structured_output(include_raw=True) returns."""
    reason = message.response_metadata.get("stop_reason")
    if reason != "end_turn":  # a refusal, a cut off answer or a schema failure is not a brief
        return {"raw": message, "parsed": None, "parsing_error": f"The model stopped with {reason}."}
    try:
        return {"raw": message, "parsed": PydanticOutputParser(pydantic_object=Brief).invoke(message), "parsing_error": None}
    except ValueError as error:
        return {"raw": message, "parsed": None, "parsing_error": error}


class OpenRouterModel:
    def __init__(self, name, api_key):
        self.name = name
        self.chat = ChatOpenAI(
            model=name,
            base_url="https://openrouter.ai/api/v1",
            api_key=api_key,
            max_tokens=16000,
            timeout=180,
            max_retries=3,
            extra_body={"usage": {"include": True}},
        )

    def searcher(self, tools):
        return self.chat.bind_tools(tools)

    def writer(self, tools):
        return self.chat.with_structured_output(Brief, method="json_schema", include_raw=True)

    def cost_of(self, message):
        return float(message.response_metadata["token_usage"].get("cost") or 0)


def create_model():
    """The key decides. Its name is not ANTHROPIC_API_KEY, because Claude Code would then bill its own work to that key."""
    name = os.environ["AGENT_MODEL"]
    if key := os.environ.get("AGENT_ANTHROPIC_API_KEY"):
        return ClaudeModel(name, key)
    if key := os.environ.get("OPENROUTER_API_KEY"):
        return OpenRouterModel(name, key)
    raise SystemExit("Set AGENT_ANTHROPIC_API_KEY, or OPENROUTER_API_KEY as the fallback.")
