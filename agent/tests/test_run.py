"""The agent must see a refusal by a real MCP server as an error."""

import sys

from langchain_mcp_adapters.client import MultiServerMCPClient

import run
from approvals import Approvals
from graph import build_graph
from langgraph.checkpoint.memory import InMemorySaver
from test_graph import DONE, FakeModel, brief

SERVER = """
from mcp.server.fastmcp import FastMCP
server = FastMCP("desk")

@server.tool()
def get_case_context(case_number: str) -> str:
    return '{"link": "https://sf/1", "comments": "pinned fingerprint mismatch"}'

@server.tool()
def get_revenue_exposure(case_number: str) -> str:
    return "{}"

@server.tool()
def apply_approved_action(action_id: str) -> str:
    raise ValueError("Refused: no person has approved this action yet.")

server.run()
"""


class WrongApprovals(Approvals):
    """Says that the action is approved, while the server knows that it is not."""

    def __init__(self):
        pass

    async def propose(self, run_id, case_number, brief):
        return [{"id": "a0", "type": "create_task", "status": "approved"}]


async def test_a_refused_write_is_recorded_as_an_error():
    client = MultiServerMCPClient({"desk": {"transport": "stdio", "command": sys.executable, "args": ["-c", SERVER]}})
    async with client.session("desk") as session:
        tools = await run.load_tools(session)
        open_brief = brief(status="needs_evidence", cause=None, missing=["The log"])
        graph = build_graph(FakeModel([DONE], [open_brief]), tools, WrongApprovals(), InMemorySaver())
        state = await graph.ainvoke({"case_number": "1", "run_id": "1"}, {"configurable": {"thread_id": "1"}})
    assert state["writes"][0]["error"] is True
    assert "no person has approved" in state["writes"][0]["result"]
