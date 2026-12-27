import assert from "node:assert/strict";
import { test } from "node:test";
import { money, problemWith, recordLink, safeLink, sourceName, tokenOf } from "../lib/desk.ts";

test("an edit must be something that Salesforce and the server accept", () => {
  assert.equal(problemWith("create_task", "Call the customer"), null);
  assert.match(problemWith("create_task", "x".repeat(256))!, /too long/);
  assert.match(problemWith("add_comment", "  ")!, /Write something/);
  assert.match(problemWith("add_comment", "é".repeat(2001))!, /too long/);
  assert.match(problemWith("update_status", "Deleted")!, /list/);
  assert.equal(problemWith("update_priority", "High"), null);
});

test("only https links are clickable", () => {
  assert.equal(safeLink("javascript:alert(1)"), null);
  assert.equal(safeLink("not a link"), null);
  assert.equal(safeLink("https://sf.example/500"), "https://sf.example/500");
});

test("a pasted sign-in link gives its token, also when a mail app wrapped it", () => {
  const link = "https://desk.test/auth/v1/verify?token=abc123&type=magiclink&redirect_to=https://site.example/";
  assert.equal(tokenOf(` ${link}\n`, "desk.test"), "abc123");
  assert.equal(tokenOf(`https://www.google.com/url?q=${encodeURIComponent(link)}&sa=D`, "desk.test"), "abc123");
  assert.equal(tokenOf(link, "other.test"), null);
  assert.equal(tokenOf("hello", "desk.test"), null);
});

test("links and names of records", () => {
  assert.equal(recordLink("https://sf.example/500abc", "00Txyz"), "https://sf.example/00Txyz");
  assert.equal(recordLink(undefined, "00Txyz"), null);
  assert.equal(sourceName("https://github.com/o/r/blob/main/data/articles/KB-022.md"), "Article KB-022");
  assert.equal(sourceName("https://sf.example/500abc", "https://sf.example/500abc"), "This case");
  assert.equal(money(240000), "$240,000");
});
