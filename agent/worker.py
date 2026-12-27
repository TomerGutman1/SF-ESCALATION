"""Take jobs from the queue: investigate an escalated case, pause for the decision, then write what was approved.

The state of a run is saved after every step under the run id of its job. So a job that was interrupted, by a pause or
by a restart, goes on from its last saved step.
"""

import asyncio
import logging

from langgraph.types import Command

from graph import WRITE_TOOL
from tracing import Trace, describe

log = logging.getLogger("desk")


class WriteFailed(Exception):
    """An approved action was not written. The job tries again; the server never writes the same action twice."""


async def advance(graph, tools, job, is_escalated, trace):
    """Move one job as far as it can go. Returns its new status: waiting, done or skipped."""
    config = {"configurable": {"thread_id": job["run_id"]}, "callbacks": [trace]}
    saved = await graph.aget_state(config)
    if not saved.values:
        # The event only says where to look. Salesforce itself says whether the case is escalated.
        if not await is_escalated(job["case_number"]):
            return "skipped"
        state = await graph.ainvoke({"case_number": job["case_number"], "run_id": job["run_id"]}, config)
    elif saved.next:
        state = await graph.ainvoke(Command(resume=True) if saved.interrupts else None, config)
    else:
        await write_again(tools, saved.values, trace)
        return "done"

    if (await graph.aget_state(config)).next:
        return "waiting"
    if not state.get("brief"):
        raise RuntimeError(f"No brief was written: {state.get('problems')}")
    check_writes(state.get("writes", []))
    return "done"


def check_writes(writes):
    failed = [write["result"] for write in writes if write["error"]]
    if failed:
        raise WriteFailed("; ".join(failed))


async def write_again(tools, state, trace):
    """The run is over, but a write failed. The server still checks the approval of each action."""
    tool = next(tool for tool in tools if tool.name == WRITE_TOOL)
    for write in state.get("writes", []):
        if write["error"]:
            await tool.ainvoke({"action_id": write["action_id"]}, {"callbacks": [trace]})


async def work(queue, graph, tools, is_escalated, cost_of=None):
    """Do every job that is ready. Returns how many there were."""
    count = 0
    while job := await queue.claim_job():
        count += 1
        trace = Trace(queue, job, cost_of)
        try:
            status, error = await advance(graph, tools, job, is_escalated, trace), None
        except Exception as problem:  # one failed job must not stop the others
            status, error = "retry", problem
            log.warning("job %s failed on try %s: %s", job["id"], job["attempts"], describe(problem))
        result = await queue.finish_job(job["id"], status, error and describe(error))
        await trace.finish(result, error)
        log.info("job %s: %s", job["id"], result)
    return count


class Worker:
    """Runs `task` once for each wake. A wake that comes during the work leads to one more round after it."""

    def __init__(self, task):
        self.task, self.waiting, self.running = task, False, None

    def wake(self):
        self.waiting = True
        if not self.running or self.running.done():
            self.running = asyncio.create_task(self.rounds())

    async def rounds(self):
        while self.waiting:
            self.waiting = False
            try:
                await self.task()
            except Exception:  # the next wake, at most a minute later, tries again
                log.exception("a round failed")
