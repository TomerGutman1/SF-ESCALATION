"""The hosted agent. The database wakes it when a case was escalated or an action was decided.

Run it with: uvicorn service:app --app-dir agent
Needs the variables of run.py, DESK_TOKEN, and DATABASE_URL for the saved state of the runs.
"""

import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

from approvals import Approvals
from graph import build_graph
from models import create_model
from run import desk_server, load_tools
from worker import Worker, work

import read_case

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)


async def is_escalated(case_number):
    case = await asyncio.to_thread(lambda: read_case.read_case(read_case.sign_in(), case_number))
    return bool(case and case["IsEscalated"])


async def one_round():
    """Open the connections only while there is work, so that a sleeping service holds none."""
    queue = Approvals(os.environ["SUPABASE_URL"], os.environ["SUPABASE_PUBLISHABLE_KEY"], os.environ["DESK_TOKEN"])
    async with AsyncPostgresSaver.from_conn_string(os.environ["DATABASE_URL"]) as saver:
        await saver.setup()
        async with desk_server().session("desk") as session:
            tools = await load_tools(session)
            model = create_model()
            await work(queue, build_graph(model, tools, queue, saver), tools, is_escalated, model.cost_of)


worker = Worker(one_round)


@asynccontextmanager
async def lifespan(app):
    worker.wake()  # work may have come in while the service was down
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/wake", status_code=202)
async def wake():
    """Open to anyone, because it takes no input: the queue alone says whether there is work."""
    worker.wake()
    return {"status": "awake"}
