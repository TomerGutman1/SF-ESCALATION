"use client";

// Public and read-only. This page must not import gate.tsx, because that opens the connection to the database.
import { ActionCard } from "../action-card";
import { Brief } from "../brief";
import demo from "../../lib/demo.json";
import { dateText, type Run } from "../../lib/desk";

const run = demo.run as unknown as Run;
const seconds = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 1000);
const { escalated, brief, decided, written } = demo.times;

export default function Page() {
  return (
    <>
      <header className="top">
        <strong>Escalation Desk</strong>
        <a href="https://github.com/TomerGutman1/SF-ESCALATION">Code on GitHub</a>
      </header>
      <main>
        <section className="card" aria-labelledby="about">
          <h2 id="about">An AI agent investigates, a person decides</h2>
          <p>
            When a support case is escalated in Salesforce, this agent finds the likely cause, shows its evidence and
            suggests changes. It writes only what a person approved.
          </p>
          <p>Below is one real run, from the escalation to the write. The company, the customer and the case are invented.</p>
          <p className="small">This is a saved copy for reading. It is not connected to the live system.</p>
        </section>

        <section className="card" aria-labelledby="course">
          <h2 id="course">What happened</h2>
          <ol className="course">
            <li><strong>Escalated in Salesforce.</strong> {dateText(escalated, true)}. The agent started by itself.</li>
            <li><strong>Brief ready after {seconds(escalated, brief)} seconds.</strong> The agent then stopped and waited for a person.</li>
            <li><strong>A person approved both changes.</strong> {dateText(decided, true)}.</li>
            <li>
              <strong>Written to Salesforce {seconds(decided, written)} seconds later.</strong> The free server had gone to sleep,
              and most of that time is the server waking up.
            </li>
          </ol>
        </section>

        <Brief run={run} open />

        <section aria-labelledby="decision">
          <h2 id="decision">The decision</h2>
          <p>The agent suggested {run.actions.length} changes. The person approved both without an edit.</p>
          {run.actions.map((action) => <ActionCard key={action.id} action={action} decide={async () => null} />)}
        </section>
      </main>
    </>
  );
}
