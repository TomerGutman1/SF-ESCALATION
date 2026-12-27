"""Investigate cases and save the runs for evals/score.py.

Usage:
  python agent/run.py --case 00001165                      one case, prints the brief and writes nothing
  python agent/run.py --evals [--repeat 3] --out runs.json  the eval set

Needs the variables of the MCP server, AGENT_MODEL, and AGENT_ANTHROPIC_API_KEY or OPENROUTER_API_KEY.
Runs that wait for an approval and write are the job of service.py.
"""

import argparse
import asyncio
import json
import os
import sys
import time
from pathlib import Path

from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_mcp_adapters.tools import load_mcp_tools

from graph import build_graph
from models import create_model

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
PARALLEL = 4
SERVER_VARIABLES = (
    "SF_LOGIN_URL", "SF_CLIENT_ID", "SF_CLIENT_SECRET", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY",
    "GITHUB_REPOSITORY", "GITHUB_TOKEN", "DESK_TOKEN", "AS_OF", "PATH", "HTTPS_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY", "NODE_EXTRA_CA_CERTS",
)


def desk_server():
    env = {name: os.environ[name] for name in SERVER_VARIABLES if name in os.environ}
    return MultiServerMCPClient(
        {"desk": {"transport": "stdio", "command": "node", "args": [str(ROOT / "mcp-server/src/index.ts")], "env": env}}
    )


async def load_tools(session):
    # Without this setting a refused write comes back as ordinary text and would be logged as done.
    return await load_mcp_tools(session, handle_tool_errors=False)


async def investigate(graph, case_number):
    started = time.monotonic()
    state = await graph.ainvoke({"case_number": case_number})
    return {
        "answer": state.get("brief") or {"status": "failed", "cause": None, "claims": [], "missing": [], "reply": "", "actions": []},
        "problems": state.get("problems", []),
        "trace": state["trace"],
        "writes": [],
        "seconds": round(time.monotonic() - started, 1),
        "cost_usd": round(state["cost_usd"], 5),
    }


def case_numbers(ids):
    """The eval set uses sample ids. The agent only ever sees the case number."""
    import read_case

    return read_case.sample_case_numbers(read_case.sign_in(), ids)


async def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--case")
    parser.add_argument("--evals", action="store_true")
    parser.add_argument("--cases", default=ROOT / "evals/cases.json", help="the eval set to run")
    parser.add_argument("--only", help="comma separated sample ids")
    parser.add_argument("--repeat", type=int, default=1)
    parser.add_argument("--out", default="runs.json")
    args = parser.parse_args()
    if sum(map(bool, (args.case, args.evals))) != 1:
        parser.error("Choose one of --case and --evals.")

    async with desk_server().session("desk") as session:
        tools = await load_tools(session)
        graph = build_graph(create_model(), tools)
        if args.case:
            print(json.dumps(await investigate(graph, args.case), indent=1, ensure_ascii=False))
            return

        ids = [case["id"] for case in json.loads(Path(args.cases).read_text(encoding="utf-8"))]
        if args.only:
            ids = [i for i in ids if i in args.only.split(",")]
        numbers = case_numbers(ids)
        gate = asyncio.Semaphore(PARALLEL)

        async def one(sample_id):
            async with gate:
                try:
                    run = await investigate(graph, numbers[sample_id])
                except Exception as error:  # one failed case must not lose the others
                    run = {"error": f"{type(error).__name__}: {error}"}
            print(sample_id, run.get("error") or run["answer"]["status"], file=sys.stderr)
            return {"case_id": sample_id, **run}

        runs = await asyncio.gather(*(one(i) for i in ids for _ in range(args.repeat)))
        document = {"model": os.environ["AGENT_MODEL"], "runs": runs}
        Path(args.out).write_text(json.dumps(document, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    asyncio.run(main())
