import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the public copy holds no address, id or email of the live system", () => {
  assert.doesNotMatch(read("../lib/demo.json"), /salesforce\.com|supabase|@|\b00[0-9a-zA-Z]{16}\b|\b500[0-9a-zA-Z]{15}\b|[0-9a-f]{8}-[0-9a-f]{4}-/);
});

test("the demo does not import the sign-in or the database", () => {
  for (const file of ["../app/demo/page.tsx", "../app/brief.tsx", "../app/action-card.tsx", "../lib/desk.ts"]) {
    assert.doesNotMatch(read(file), /from "[^"]*(gate|supabase)[^"]*"/, file);
  }
});

test("the built demo page loads no code that can reach the database", { skip: !existsSync(new URL("../out/demo", import.meta.url)) }, () => {
  const chunks = new URL("../out/_next/static/chunks/", import.meta.url);
  const page = read("../out/demo/index.html");
  const names = readdirSync(chunks, { recursive: true }).map(String).filter((name) => name.endsWith(".js"));
  const canConnect = (name: string) => /GoTrueClient|sb_publishable_/.test(readFileSync(new URL(name, chunks), "utf8"));
  const used = names.filter((name) => page.includes(name));
  assert.ok(used.length > 0 && names.some(canConnect), "the test must be able to find the database code of the other pages");
  assert.deepEqual(used.filter(canConnect), []);
});
