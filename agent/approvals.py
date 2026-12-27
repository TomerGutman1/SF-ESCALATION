"""The database, as the agent sees it: it can propose actions and take jobs, never approve anything."""

import httpx


class Approvals:
    def __init__(self, url, publishable_key, token):
        self.url = f"{url.rstrip('/')}/rest/v1/rpc"
        self.headers = {"apikey": publishable_key, "x-desk-token": token}

    async def call(self, name, **args):
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(f"{self.url}/{name}", json=args, headers=self.headers)
        response.raise_for_status()
        return response.json() if response.content else None

    async def propose(self, run_id, case_number, brief):
        return await self.call("propose_actions", p_run=run_id, p_case_number=case_number, p_brief=brief)

    async def actions(self, run_id):
        return await self.call("run_actions", p_run=run_id)

    async def claim_job(self):
        return await self.call("claim_job")

    async def record_spans(self, job_id, spans):
        return await self.call("record_spans", p_job=job_id, p_spans=spans)

    async def finish_job(self, job_id, status, error=None):
        return await self.call("finish_job", p_job=job_id, p_status=status, p_error=error)
