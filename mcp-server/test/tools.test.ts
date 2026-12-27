import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { beforeEach, expect, test } from "vitest";
import { createServer } from "../src/server.ts";
import type { Services } from "../src/services.ts";

const NOW = new Date("2026-12-27T09:00:00Z");
const caseRow = {
  Id: "500000000000001AAA",
  CaseNumber: "00001165",
  Subject: "Gateway cannot reach the warehouse system",
  Description: "Refused since Wednesday.",
  Status: "Escalated",
  Priority: "High",
  Origin: "Email",
  IsEscalated: true,
  Reported_At__c: "2026-12-23T10:00:00.000+0000",
  Escalated_At__c: "2026-12-27T01:12:00.000+0000",
  Response_Due__c: "2026-12-27T05:12:00.000+0000",
  EngineeringReqNumber__c: null,
  AccountId: "001000000000001AAA",
  Account: { Name: "Halden Freight", Industry: "Transportation", SLA__c: "Platinum" },
  Contact: { Name: "Ingrid Solvang", Email: "ingrid.solvang@halden.example" },
  CaseComments: { records: [{ CommentBody: "Support: resolves to a public address." }] },
};

let queries: string[];
let services: Services;
let rows: (soql: string) => object[];

beforeEach(() => {
  queries = [];
  rows = (soql) => (soql.includes("FROM Case") ? [caseRow] : []);
  services = {
    now: () => NOW,
    salesforce: {
      query: async (soql) => {
        queries.push(soql);
        return rows(soql) as never;
      },
      link: async (id) => `https://org.example/${id}`,
    },
    search: async () => [],
    issue: async () => null,
    articleLink: (id) => `https://repo.example/${id}.md`,
  };
});

async function call(name: string, args: Record<string, unknown>) {
  const client = new Client({ name: "test", version: "1.0.0" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer(services).connect(right), client.connect(left)]);
  try {
    return await client.callTool({ name, arguments: args });
  } finally {
    await client.close();
  }
}

const data = (result: Awaited<ReturnType<typeof call>>) => result.structuredContent as Record<string, any>;
const text = (result: Awaited<ReturnType<typeof call>>) => JSON.stringify(result.content);

test("offers five tools, all marked read only", async () => {
  const client = new Client({ name: "test", version: "1.0.0" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer(services).connect(right), client.connect(left)]);
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual([
    "find_similar_cases",
    "get_case_context",
    "get_engineering_status",
    "get_revenue_exposure",
    "search_knowledge",
  ]);
  expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  await client.close();
});

test("get_case_context returns the history and a missed deadline", async () => {
  const result = data(await call("get_case_context", { case_number: "00001165" }));
  expect(result.account).toEqual({ name: "Halden Freight", industry: "Transportation", service_level: "Platinum" });
  expect(result.comments).toEqual(["Support: resolves to a public address."]);
  expect(result.response_deadline).toEqual({
    due_at: "2026-12-27T05:12:00.000Z",
    overdue: true,
    hours_left: -3.8,
  });
  expect(result.link).toBe("https://org.example/500000000000001AAA");
});

test("get_case_context copes with a case without deadline, contact or comments", async () => {
  rows = () => [{ ...caseRow, Response_Due__c: null, Contact: null, CaseComments: null }];
  const result = data(await call("get_case_context", { case_number: "00001165" }));
  expect(result.response_deadline).toBeNull();
  expect(result.contact).toBeNull();
  expect(result.comments).toEqual([]);
});

test.each(["1165", "00001165' OR Name != '", "", "abcdefgh"])("refuses the case number %j", async (case_number) => {
  const result = await call("get_case_context", { case_number }).catch((error) => ({ isError: true, error }));
  expect(result.isError).toBe(true);
  expect(queries).toEqual([]);
});

test("an unknown case is an error the model can read", async () => {
  rows = () => [];
  const result = await call("get_case_context", { case_number: "99999999" });
  expect(result.isError).toBe(true);
  expect(text(result)).toContain("No case 99999999");
});

test("get_revenue_exposure adds up open renewals and counts the days", async () => {
  rows = (soql) => {
    if (soql.includes("FROM Case")) return [caseRow];
    if (soql.includes("FROM Contract"))
      return [{ Id: "c1", StartDate: "2026-02-14", EndDate: "2027-02-13", Status: "Activated" }];
    return [{ Id: "o1", Name: "Halden renewal", Amount: 186000, CloseDate: "2027-02-14", StageName: "Negotiation/Review" }];
  };
  const result = data(await call("get_revenue_exposure", { case_number: "00001165" }));
  expect(result.amount_at_stake).toBe(186000);
  expect(result.next_renewal_date).toBe("2027-02-14");
  expect(result.days_to_renewal).toBe(49);
  expect(result.contracts[0].end_date).toBe("2027-02-13");
});

test("get_revenue_exposure says when there is no open renewal", async () => {
  const result = data(await call("get_revenue_exposure", { case_number: "00001165" }));
  expect(result.amount_at_stake).toBeNull();
  expect(result.days_to_renewal).toBeNull();
});

test("find_similar_cases links solved cases and hides the customer", async () => {
  services.search = async () => [
    { id: "CASE-022", title: "Gateway connects to the wrong server", area: "Network", body: "Fix: DNS", similarity: 0.91 },
  ];
  rows = () => [{ Id: "500x", CaseNumber: "00001050", Sample_Id__c: "CASE-022" }];
  const result = data(await call("find_similar_cases", { description: "refused after DNS change" }));
  expect(result.cases).toEqual([
    {
      case_number: "00001050",
      subject: "Gateway connects to the wrong server",
      area: "Network",
      summary: "Fix: DNS",
      similarity: 0.91,
      link: "https://org.example/500x",
    },
  ]);
  expect(queries[0]).not.toContain("Account");
});

test("search_knowledge returns passages with links", async () => {
  services.search = async (query, kind, limit) => {
    expect([query, kind, limit]).toEqual(["pinned fingerprint", "article", 3]);
    return [{ id: "KB-002", title: "Pinned", area: "Gateway", body: "Fix: replace", similarity: 0.9 }];
  };
  const result = data(await call("search_knowledge", { query: "pinned fingerprint", limit: 3 }));
  expect(result.articles[0]).toMatchObject({ id: "KB-002", passage: "Fix: replace", link: "https://repo.example/KB-002.md" });
});

test("get_engineering_status returns status, owner and last update", async () => {
  services.issue = async () => ({
    title: "TG-398: Cursor", state: "open", labels: ["engineering", "status: in progress"],
    body: "**Owner:** Sync engine team\n\nIn review.", updated_at: "2026-12-26T10:00:00Z", url: "https://git.example/2",
  });
  const result = data(await call("get_engineering_status", { ticket: "TG-398" }));
  expect(result).toMatchObject({ ticket: "TG-398", status: "in progress", owner: "Sync engine team", last_update: "2026-12-26T10:00:00Z" });
});

test("get_engineering_status refuses a wrong id and reports a missing ticket", async () => {
  const wrong = await call("get_engineering_status", { ticket: "../../user" }).catch(() => ({ isError: true }));
  expect(wrong.isError).toBe(true);
  const missing = await call("get_engineering_status", { ticket: "TG-999" });
  expect(missing.isError).toBe(true);
  expect(text(missing)).toContain("No ticket TG-999");
});

test("a failing service does not leak its details", async () => {
  services.salesforce.query = async () => {
    throw new Error("Bearer 00Dsecret was refused");
  };
  const result = await call("get_case_context", { case_number: "00001165" });
  expect(result.isError).toBe(true);
  expect(text(result)).not.toContain("00Dsecret");
});
