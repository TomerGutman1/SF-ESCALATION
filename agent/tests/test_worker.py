"""The queue drives a run from the event to the write, also through failures and restarts."""

import asyncio
import os

import pytest
from langchain_core.tools import tool
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

import test_graph
from graph import build_graph
from test_graph import DONE, TOOLS, FakeApprovals, FakeModel, brief, search
from worker import Worker, work

JOB = {"id": 1, "run_id": "run-1", "case_number": "00001165", "attempts": 1}
TASK = [{"type": "create_task", "value": "Call", "reason": "r"}]


class FakeQueue(FakeApprovals):
    def __init__(self):
        super().__init__()
        self.jobs, self.finished, self.spans = [], [], []

    async def claim_job(self):
        return self.jobs.pop(0) if self.jobs else None

    async def record_spans(self, job_id, spans):
        self.spans += spans

    async def finish_job(self, job_id, status, error=None):
        self.finished.append((status, error))
        return status


@pytest.fixture(autouse=True)
def nothing_approved():
    test_graph.APPROVED.clear()


async def escalated(case_number):
    return True


def model():
    return FakeModel([search("pinned"), DONE], [brief(actions=TASK)])


async def do_job(queue, graph, tools=TOOLS, check=escalated):
    queue.jobs.append(JOB)
    await work(queue, graph, tools, check)
    return queue.finished[-1]


async def test_a_job_waits_for_the_decision_and_then_writes():
    queue = FakeQueue()
    graph = build_graph(model(), TOOLS, queue, InMemorySaver())
    assert await do_job(queue, graph) == ("waiting", None)
    assert await do_job(queue, graph) == ("waiting", None)  # an early wake is not an approval
    queue.decide(0, "approved")
    assert await do_job(queue, graph) == ("done", None)
    assert queue.proposals == 1


async def test_a_case_that_is_not_escalated_costs_nothing():
    async def calm(case_number):
        return False

    queue, fake = FakeQueue(), model()
    assert await do_job(queue, build_graph(fake, TOOLS, queue, InMemorySaver()), check=calm) == ("skipped", None)
    assert fake.asked == []


async def test_a_failed_step_is_retried_without_repeating_the_steps_before_it():
    queue, fake = FakeQueue(), model()
    real, queue.propose = queue.propose, None  # the database is down when the brief is ready
    graph = build_graph(fake, TOOLS, queue, InMemorySaver())
    status, error = await do_job(queue, graph)
    assert status == "retry" and "TypeError" in error
    asked = len(fake.asked)
    queue.propose = real
    assert await do_job(queue, graph) == ("waiting", None)
    assert len(fake.asked) == asked


async def test_a_failed_write_is_tried_again():
    down = [True]

    @tool
    def apply_approved_action(action_id: str) -> str:
        """Write."""
        if down[0]:
            raise RuntimeError("Salesforce is down")
        written.append(action_id)
        return "applied"

    written, queue = [], FakeQueue()
    tools = [*TOOLS[:3], apply_approved_action]
    graph = build_graph(model(), tools, queue, InMemorySaver())
    await do_job(queue, graph, tools)
    queue.decide(0, "approved")
    status, error = await do_job(queue, graph, tools)
    assert status == "retry" and "Salesforce is down" in error
    down[0] = False
    assert await do_job(queue, graph, tools) == ("done", None)
    assert written == ["a0"]


async def test_a_wake_during_the_work_starts_one_more_round():
    rounds, gate = [], asyncio.Event()

    async def task():
        rounds.append(1)
        await gate.wait()

    worker = Worker(task)
    worker.wake()
    await asyncio.sleep(0)
    worker.wake()
    worker.wake()
    gate.set()
    await worker.running
    assert len(rounds) == 2


@pytest.mark.skipif("TEST_DATABASE_URL" not in os.environ, reason="needs a PostgreSQL")
async def test_a_paused_run_survives_a_restart():
    address, queue = os.environ["TEST_DATABASE_URL"], FakeQueue()
    async with AsyncPostgresSaver.from_conn_string(address) as saver:
        await saver.setup()
        await saver.adelete_thread(JOB["run_id"])
        assert await do_job(queue, build_graph(model(), TOOLS, queue, saver)) == ("waiting", None)
    queue.decide(0, "approved")
    # A new connection, a new graph, and a model that has nothing left to say.
    async with AsyncPostgresSaver.from_conn_string(address) as saver:
        assert await do_job(queue, build_graph(FakeModel([], []), TOOLS, queue, saver)) == ("done", None)
