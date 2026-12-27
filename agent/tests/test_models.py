"""What the agent sends to the Claude API, checked against a local server. No key and no network."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.tools import tool

import models

BRIEF = {
    "status": "needs_evidence", "cause": None, "explanation": "Not known.", "claims": [],
    "missing": ["The log"], "reply": "Hello", "actions": [],
}


@tool
def search_knowledge(query: str) -> str:
    """Articles."""
    return ""


@pytest.fixture
def api():
    """A stand-in for the Claude API that records the requests."""

    class Handler(BaseHTTPRequestHandler):
        stop_reason, seen = "end_turn", []

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            self.seen.append((self.headers, body))
            answer = json.dumps({
                "id": "msg_1", "type": "message", "role": "assistant", "model": body["model"],
                "content": [{"type": "text", "text": json.dumps(BRIEF)}], "stop_reason": Handler.stop_reason,
                "stop_sequence": None, "usage": {"input_tokens": 1000, "output_tokens": 100},
            }).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(answer)))
            self.end_headers()
            self.wfile.write(answer)

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    Handler.seen, Handler.url = [], f"http://127.0.0.1:{server.server_port}"
    yield Handler
    server.shutdown()


def claude(api):
    model = models.ClaudeModel("claude-sonnet-5-6", "test-key")
    model.chat = model.chat.model_copy(update={"anthropic_api_url": api.url})
    return model


def test_ignores_the_settings_of_a_surrounding_claude_session(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://session.invalid")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "session-key")
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "session-token")
    monkeypatch.setenv("AGENT_ANTHROPIC_API_KEY", "agent-key")
    monkeypatch.setenv("AGENT_MODEL", "claude-sonnet-5-6")
    client = models.create_model().chat._async_client
    assert str(client.base_url).rstrip("/") == "https://api.anthropic.com"
    assert client.api_key == "agent-key"
    assert "session-token" not in str(client.auth_headers)


def test_openrouter_is_the_fallback(monkeypatch):
    monkeypatch.delenv("AGENT_ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("OPENROUTER_API_KEY", "x")
    monkeypatch.setenv("AGENT_MODEL", "anthropic/claude-sonnet-5.6")
    assert isinstance(models.create_model(), models.OpenRouterModel)
    monkeypatch.delenv("OPENROUTER_API_KEY")
    with pytest.raises(SystemExit):
        models.create_model()


async def test_both_requests_carry_the_same_tools_and_only_the_brief_has_a_schema(api):
    model = claude(api)
    await model.searcher([search_knowledge]).ainvoke([HumanMessage("Hi")])
    answer = await model.writer([search_knowledge]).ainvoke([HumanMessage("Hi")])
    (_, search), (_, write) = api.seen
    assert search["tools"] == write["tools"]
    assert "format" not in search["output_config"]
    assert write["output_config"]["format"]["type"] == "json_schema"
    assert write["output_config"]["effort"] == search["output_config"]["effort"] == "medium"
    assert write["tool_choice"] == {"type": "none"} and "tool_choice" not in search
    assert search["cache_control"] == write["cache_control"] == {"type": "ephemeral"}
    assert answer["parsed"].missing == ["The log"]
    assert model.cost_of(answer["raw"]) == pytest.approx(0.003)


@pytest.mark.parametrize("reason", ["refusal", "max_tokens", "schema_enforcement_failed"])
async def test_a_stopped_answer_is_not_a_brief(api, reason):
    api.stop_reason = reason
    answer = await claude(api).writer([search_knowledge]).ainvoke([HumanMessage("Hi")])
    assert answer["parsed"] is None and reason in str(answer["parsing_error"])


def test_cost_counts_the_cache_and_the_long_prompt_price():
    def message(**usage):
        return AIMessage("", response_metadata={"usage": usage})

    sonnet = models.ClaudeModel("claude-sonnet-5-6", "x")
    usage = {"input_tokens": 1000, "cache_creation_input_tokens": 2000, "cache_read_input_tokens": 10000, "output_tokens": 500}
    assert sonnet.cost_of(message(**usage)) == pytest.approx((2 * 1000 + 2.5 * 2000 + 0.1 * 10000 + 10 * 500) / 1e6)
    haiku = models.ClaudeModel("claude-haiku-5-5", "x")
    assert haiku.cost_of(message(input_tokens=100_001, output_tokens=0)) == pytest.approx(0.0500005)


def test_opus_is_refused():
    with pytest.raises(ValueError, match="no price"):
        models.ClaudeModel("claude-opus-5-6", "x")
