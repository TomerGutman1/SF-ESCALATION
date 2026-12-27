import json

import pytest
from langchain_core.messages import AIMessage
from langchain_core.tools import tool

from brief import Brief
from graph import MAX_ROUNDS, build_graph

CASE = {"link": "https://sf/1", "comments": ["Support: `pinned fingerprint mismatch`"]}


@tool
def get_case_context(case_number: str) -> str:
    """Case."""
    return json.dumps(CASE, indent=1)


@tool
def get_revenue_exposure(case_number: str) -> str:
    """Revenue."""
    return json.dumps({"amount_at_stake": 24000})


@tool
def search_knowledge(query: str) -> str:
    """Articles."""
    if query == "broken":
        raise RuntimeError("search is down")
    return json.dumps({"articles": [{"id": "KB-002", "link": "https://kb/2"}]})


TOOLS = [get_case_context, get_revenue_exposure, search_knowledge]


def brief(**changes):
    values = {
        "status": "cause_found", "cause": "KB-002", "explanation": "Pinned.",
        "claims": [{"text": "Pinned", "source": "https://sf/1", "quote": "pinned fingerprint mismatch"}],
        "missing": [], "reply": "Hello", "actions": [],
    }
    return Brief(**{**values, **changes})


class FakeModel:
    """Plays back prepared answers and records what it was asked."""

    def __init__(self, turns, briefs):
        self.turns, self.briefs, self.asked, self.bound = iter(turns), iter(briefs), [], None

    def searcher(self, tools):
        self.bound = [t.name for t in tools]
        return Runner(self, lambda: next(self.turns))

    def writer(self, tools):
        def answer():
            parsed = next(self.briefs)
            raw = AIMessage("", response_metadata={"cost": 0.01})
            return {"raw": raw, "parsed": parsed, "parsing_error": None if parsed else "bad json"}

        return Runner(self, answer)

    def cost_of(self, message):
        return message.response_metadata.get("cost", 0)


class Runner:
    def __init__(self, model, answer):
        self.model, self.answer = model, answer

    async def ainvoke(self, messages):
        self.model.asked.append(messages)
        return self.answer()


def search(query, call_id="1", name="search_knowledge"):
    return AIMessage("", tool_calls=[{"name": name, "args": {"query": query}, "id": call_id}])


DONE = AIMessage("Done", response_metadata={"cost": 0.02})


async def test_finds_a_cause_and_records_the_trace():
    model = FakeModel([search("pinned"), DONE], [brief()])
    state = await build_graph(model, TOOLS).ainvoke({"case_number": "00001165"})
    assert state["brief"]["cause"] == "KB-002"
    assert state["problems"] == []
    assert [c["tool"] for c in state["trace"]] == ["get_case_context", "get_revenue_exposure", "search_knowledge"]
    assert state["cost_usd"] == pytest.approx(0.03)
    assert model.bound == ["search_knowledge"]


async def test_an_invented_quote_is_sent_back_once():
    wrong = brief(claims=[{"text": "x", "source": "https://sf/1", "quote": "the disk was full"}])
    model = FakeModel([search("pinned"), DONE], [wrong, brief()])
    state = await build_graph(model, TOOLS).ainvoke({"case_number": "1"})
    assert state["problems"] == [] and state["briefs"] == 2
    assert "the disk was full" in model.asked[-1][-1].content


async def test_problems_stay_visible_after_the_last_try():
    wrong = brief(cause="KB-777")
    model = FakeModel([search("pinned"), DONE], [wrong, wrong])
    state = await build_graph(model, TOOLS).ainvoke({"case_number": "1"})
    assert state["briefs"] == 2 and "article" in state["problems"][0]


async def test_missing_evidence_must_be_named():
    vague = brief(status="needs_evidence", cause=None, missing=[])
    clear = brief(status="needs_evidence", cause=None, missing=["The gateway log"])
    model = FakeModel([DONE], [vague, clear])
    state = await build_graph(model, TOOLS).ainvoke({"case_number": "1"})
    assert state["brief"]["missing"] == ["The gateway log"] and state["problems"] == []


async def test_stops_searching_at_the_limit_without_an_open_request():
    model = FakeModel([search(f"q{i}", str(i)) for i in range(MAX_ROUNDS)], [brief()])
    state = await build_graph(model, TOOLS).ainvoke({"case_number": "1"})
    assert state["rounds"] == MAX_ROUNDS
    assert not getattr(model.asked[-1][-2], "tool_calls", None)


async def test_a_failed_or_unknown_tool_is_reported_to_the_model():
    model = FakeModel([search("broken"), search("x", "2", "delete_everything"), DONE], [brief(), brief()])
    state = await build_graph(model, TOOLS).ainvoke({"case_number": "1"})
    assert [c["error"] for c in state["trace"]] == [False, False, True, True]
