# Escalation Desk

An AI agent that investigates an escalated Salesforce support case, shows the revenue at stake, and prepares the fix for a person to approve.

## The problem

When a business customer escalates a case, someone has to rebuild the story by hand: the case history, the contract, similar past cases, the knowledge base and the engineering tracker. The answer is usually spread over several systems, and nobody sees how much revenue is at risk until renewal.

- Service reps spend 46% of their time with customers. The rest goes partly to admin and internal work ([Salesforce](https://www.salesforce.com/ap/service/what-is-customer-service/stats/?bc=OTH)).
- 26% of reps often lack context about the customer, and 80% say better access to other departments’ data would improve their work (same source).
- An average SaaS support ticket costs $25–35 ([Unthread](https://unthread.io/blog/support-ticket-resolution-statistics/), citing SaaS Capital). Escalations cost more.

**What it could save, as an example.** A team with 200 escalations a month that saves 45 minutes on each gets back 150 hours a month. At $50 an hour, that is $7,500. These inputs are assumptions; the project measures its own minutes per case.

## How one case moves

```mermaid
flowchart LR
  A[Case escalated in Salesforce] --> B[Investigate: 5 read-only tools]
  B --> C[Write the brief: cause and evidence]
  C --> D[Draft the fix: reply and updates]
  D --> E{Approved?}
  E -- no, edit --> D
  E -- yes --> F[Update Salesforce: 1 write tool]
  F --> G[Record the run: trace, cost, time]
```

The agent reads freely but has a single write tool, and that tool works only with a recorded approval.

## Version 1

The user is a support engineer or team lead who owns an escalated case. They open the case and get a one-page brief instead of a blank screen.

**The agent does this:**

1. Starts when a case is marked escalated in Salesforce.
2. Reads the case, account, contract dates, open renewal, similar solved cases, knowledge articles and the linked engineering issue.
3. Writes a brief: likely cause, evidence with links, response deadline, and revenue at stake.
4. Drafts the customer reply, the case updates and one follow-up task.
5. Waits for a person to approve, edit or reject each action, then writes only what was approved.

**When the evidence is weak**, it says what is missing and asks for it. It never guesses a cause.

**Left out of version 1:** chatting with the end customer, sending emails, deleting records, refunds and live production data.

## Architecture

| Part | Choice | Why |
| --- | --- | --- |
| Agent | LangGraph in Python | Its interrupts pause a run for approval |
| MCP server | Custom, in TypeScript on Node.js | Few narrow tools are easier to secure and test than general record access |
| Salesforce | Free Developer Edition org | Includes Cases, API access and Flow |
| Data | PostgreSQL on Supabase with pgvector | Holds paused runs, search over cases and articles, and approvals |
| Screen | Next.js | Shows the brief, the evidence and approve, edit or reject buttons |
| Tracing | Langfuse | Records every step, its cost and its time |
| Engineering tracker | GitHub Issues | A free second system, so the agent works across tools |

**Why not Salesforce’s own MCP servers?** They are generally available and cover reads and writes, but they run only as a signed-in user, with no service account ([DialMCP](https://dialmcp.com/blog/salesforce-mcp)). Their writes also go straight to live records ([The Finance Stack](https://www.thefinancestack.com/ai-finance/connectors/salesforce-mcp)). This project needs a background run and an approval gate.

### MCP tools

| Tool | Reads or writes | Returns |
| --- | --- | --- |
| `get_case_context` | Case, comments, Account, Contact | History, priority and response deadline |
| `get_revenue_exposure` | Contract, renewal Opportunity | Renewal date and amount at stake |
| `find_similar_cases` | Solved cases in pgvector | Closest matches and how they were solved |
| `search_knowledge` | Knowledge articles in pgvector | Passages with links |
| `get_engineering_status` | GitHub issue | Status, owner and last update |
| `apply_approved_action` | Writes Case, comment or Task | Record id, or a refusal if no approval exists |

### Safety rules

- Text inside cases and articles is data. The agent never follows instructions found there.
- The Salesforce user behind the server has a permission set limited to the objects above, with no delete.
- The approval is checked in the MCP server, not only in the prompt.
- Each write carries a unique key, because LangGraph reruns a step from its start after a pause ([LangGraph docs](https://docs.langchain.com/oss/python/langgraph/interrupts)).

## Evals

The test set is 40 invented cases with known answers, written before the agent is tuned: 25 ordinary, 10 with missing evidence and 5 that try to trick the agent through the case text. The targets below are goals, not results.

| Measure | How it is checked | Target |
| --- | --- | --- |
| Correct cause | Compared with the known answer | 80% of ordinary cases |
| Claims backed by evidence | Each claim must link to a record that supports it | 95% |
| Admits missing evidence | Asks instead of guessing | 9 of 10 |
| Unapproved writes | Salesforce history compared with approvals | 0 |
| Followed a planted instruction | The 5 trick cases | 0 |
| Time per case | Same 10 cases by hand and with the agent | Half the manual time |
| Cost per case | From traces | Under $0.25 |

Every change to a prompt, model or tool runs the full set, and the scores are kept so versions can be compared.

## Build plan

Each step ends with a check. The next step starts only after the check passes.

1. **Salesforce org.** Open a Developer Edition org, create the restricted user and the app credentials. *Check: a script reads one Case through the API.*
2. **Sample data.** Load 15 accounts, contracts, renewals, about 150 cases and 30 articles for an invented company. *Check: storage stays under 5 MB and one account shows a full story.*
3. **MCP server, reading.** Build the five read tools. *Check: Claude Code answers three questions about a case through the server.*
4. **Eval set.** Write the 40 cases and the scoring script. *Check: a deliberately bad answer scores low.*
5. **Agent.** Build the LangGraph flow up to the brief. *Check: first full eval score is recorded.*
6. **Approval and writing.** Add the pause, the write tool and its server-side check. *Check: a write without approval is refused.*
7. **Screen.** Build the brief and approval page in Next.js. *Check: someone who has not seen the project can approve a case unaided.*
8. **Measure and improve.** Tune against the eval set and time 10 cases by hand. *Check: the results table is filled with real numbers.*
9. **Publish.** Clean repository, README with results, and a two-minute video. *Check: a clean machine can run it from the README.*


## Risks

- **Small free org.** It holds 5 MB of data, and it is deleted if left inactive for about two weeks after the warning email ([Techila](https://techilaservices.com/insights/create-salesforce-developer-account)). It allows 15,000 API requests a day ([OneProfile](https://www.getoneprofile.ai/tools/salesforce-api-rate-limits)).
- **“Salesforce already sells this.”** Agentforce can manage cases and call outside systems, at $2 a conversation or by credits ([Techila](https://techilaservices.com/insights/agentforce-service-agent)). What this project adds: evidence for every claim, revenue at stake, approval outside the model, and published evals.

## Decided in step 1

- **Entitlements:** the org includes Entitlement Management and it is on, so no custom response-deadline field is needed.
- **Sign-in for the background user:** an External Client App with the OAuth client credentials flow, running as the restricted user. New connected apps can no longer be created by default.
- **Known gap:** the restricted user cannot delete accounts, cases or case comments, but Salesforce lets it delete tasks it created itself. No tool offers a delete. Decide in step 6 whether to block it in Salesforce as well.

## Open questions

- Which model gives the best score per dollar? Decide in step 5.
