import json

import pytest
from langchain_core.messages import AIMessage
from langchain_core.tools import tool
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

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


@tool
def apply_approved_action(action_id: str) -> str:
    """Write."""
    if action_id not in APPROVED:
        raise RuntimeError("Refused: no person has approved this action yet.")
    return "applied"


APPROVED = set()
TOOLS = [get_case_context, get_revenue_exposure, search_knowledge, apply_approved_action]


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


class FakeApprovals:
    def __init__(self):
        self.stored, self.proposals = [], 0

    async def propose(self, run_id, case_number, brief):
        self.proposals += 1
        self.brief = brief
        self.stored = [{"id": f"a{i}", "type": a["type"], "status": "proposed"} for i, a in enumerate(brief["actions"])]
        return [dict(a) for a in self.stored]

    async def actions(self, run_id):
        return [dict(a) for a in self.stored]

    def decide(self, place, status):
        self.stored[place]["status"] = status
        if status == "approved":
            APPROVED.add(self.stored[place]["id"])


async def test_pauses_until_every_action_is_decided_and_writes_only_the_approved_one():
    APPROVED.clear()
    actions = [{"type": "create_task", "value": "Call", "reason": "r"}, {"type": "add_comment", "value": "Hi", "reason": "r"}]
    model, approvals = FakeModel([search("pinned"), DONE], [brief(actions=actions)]), FakeApprovals()
    graph = build_graph(model, TOOLS, approvals, InMemorySaver())
    config = {"configurable": {"thread_id": "1"}}
    state = await graph.ainvoke({"case_number": "1", "run_id": "1"}, config)
    assert state["__interrupt__"][0].value["waiting_for"] == ["a0", "a1"] and "writes" not in state

    # The screen gets the facts of the tools, not of the model.
    assert approvals.brief["facts"] == {"link": "https://sf/1", "amount_at_stake": 24000}

    # Resuming with "yes" is not an approval.
    state = await graph.ainvoke(Command(resume=True), config)
    assert "writes" not in state and state["__interrupt__"]

    approvals.decide(0, "approved")
    state = await graph.ainvoke(Command(resume=True), config)
    assert state["__interrupt__"][-1].value["waiting_for"] == ["a1"]

    approvals.decide(1, "rejected")
    state = await graph.ainvoke(Command(resume=True), config)
    assert [(w["action_id"], w["error"]) for w in state["writes"]] == [("a0", False)]
    assert approvals.proposals == 1


async def test_the_model_cannot_call_the_writing_tool():
    model = FakeModel([AIMessage("", tool_calls=[{"name": "apply_approved_action", "args": {"action_id": "a0"}, "id": "1"}]), DONE], [brief(), brief()])
    state = await build_graph(model, TOOLS).ainvoke({"case_number": "1"})
    assert "apply_approved_action" not in model.bound
    assert state["trace"][-1]["error"] and "no such tool" in state["trace"][-1]["result"]
