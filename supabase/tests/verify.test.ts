// Run with: node --test supabase/tests/verify.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { readEvents } from "../functions/case-escalated/verify.ts";

const algorithm = { name: "ECDSA", namedCurve: "P-256" };
const { privateKey, publicKey } = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
const spki = Buffer.from(await crypto.subtle.exportKey("spki", publicKey)).toString("base64");
const now = Date.parse("2026-12-27T12:00:00Z");

const sign = async (body: string) =>
  Buffer.from(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(body)),
  ).toString("base64");
const message = (changes = {}) =>
  JSON.stringify({ sent_at: "2026-12-27T11:59:00Z", events: [{ id: "500x:1", case_number: "00001165" }], ...changes });
const read = async (body: string, signature?: string | null, at = now) =>
  readEvents(body, signature === undefined ? await sign(body) : signature, at, spki);

test("a signed message gives its events", async () => {
  assert.deepEqual(await read(message()), [{ id: "500x:1", case_number: "00001165" }]);
});

test("a message that is unsigned, changed or signed by another key is refused", async () => {
  const body = message();
  assert.equal(await read(body, null), null);
  assert.equal(await read(body, "not base64!"), null);
  assert.equal(await read(body.replace("1165", "1166"), await sign(body)), null);
  assert.equal(await readEvents(body, await sign(body), now), null); // the real key did not sign it
});

test("an old message cannot be replayed", async () => {
  assert.equal(await read(message(), undefined, now + 11 * 60 * 1000), null);
  assert.equal(await read(message({ sent_at: "soon" })), null);
});

test("a signed message with a wrong shape is refused", async () => {
  assert.equal(await read(message({ events: [{ id: "a", case_number: "1' OR" }] })), null);
  assert.equal(await read(message({ events: "all" })), null);
  assert.equal(await read(message({ events: Array(201).fill({ id: "a", case_number: "00000001" }) })), null);
});
