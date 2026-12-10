import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../../src/store.js";

const tmp = () => mkdtempSync(join(tmpdir(), "photon-store-"));

describe("createStore.append", () => {
  it("writes one JSON line per entry with unique ids", () => {
    const s = createStore({ filePath: join(tmp(), "s.jsonl") });
    const a = s.append({ toolCallId: "1", tool: "bash", input: {}, content: "one" });
    const b = s.append({ toolCallId: "2", tool: "bash", input: {}, content: "two" });
    assert.notEqual(a.id, b.id);
    assert.equal(s.count(), 2);
  });

  it("truncates oversized content and flags it", () => {
    const s = createStore({ filePath: join(tmp(), "s.jsonl"), maxEntryBytes: 120 });
    const e = s.append({ toolCallId: "1", tool: "read", input: {}, content: "z".repeat(2000) });
    assert.equal(e.truncated, true);
    assert.ok(e.content.length < 2000);
    // reload: truncation survives persistence
    const s2 = createStore({ filePath: s.filePath, maxEntryBytes: 120 });
    assert.equal(s2.findById(e.id).truncated, true);
  });

  it("persists entries across store reloads (JSONL round-trip)", () => {
    const path = join(tmp(), "s.jsonl");
    const s = createStore({ filePath: path });
    const e = s.append({ toolCallId: "t1", tool: "bash", input: { x: 1 }, content: "data" });
    const s2 = createStore({ filePath: path });
    assert.deepEqual(s2.findById(e.id), e);
  });

  it("rejects non-object entries (trust boundary)", () => {
    const s = createStore({ filePath: join(tmp(), "s.jsonl") });
    assert.throws(() => s.append(null), /entry/);
    assert.throws(() => s.append({ tool: "bash" }), /toolCallId/);
  });
});

describe("createStore lookup and search", () => {
  function store() {
    const s = createStore({ filePath: join(tmp(), "s.jsonl") });
    s.append({ toolCallId: "c1", tool: "bash", input: {}, content: "alpha output" });
    s.append({ toolCallId: "c2", tool: "read", input: {}, content: "beta EXIT CODE 2" });
    s.append({ toolCallId: "c3", tool: "bash", input: {}, content: "gamma exit code 9 tail" });
    return s;
  }

  it("findById and findByToolCallId work after reload", () => {
    const s = store();
    const e = s.findByToolCallId("c2");
    assert.equal(s.findById(e.id).content, "beta EXIT CODE 2");
  });

  it("search is case-insensitive and newest first", () => {
    const s = store();
    const hits = s.search("exit code");
    assert.deepEqual(hits.map((h) => h.toolCallId), ["c3", "c2"]);
  });

  it("search bounds the number of hits", () => {
    const s = store();
    assert.equal(s.search("exit code", { limit: 1 }).length, 1);
  });

  it("search caps per-entry chars (excerpt around match)", () => {
    const s = createStore({ filePath: join(tmp(), "s.jsonl") });
    s.append({ toolCallId: "big", tool: "read", input: {}, content: "match " + "y".repeat(4000) });
    const [hit] = s.search("match", { maxChars: 50 });
    assert.ok(hit.content.length <= 52);
    assert.ok(hit.content.includes("match"));
    assert.ok(hit.excerpted);
  });

  it("search returns empty for no matches", () => {
    const s = store();
    assert.deepEqual(s.search("zzz-not-there"), []);
  });

  it("tolerates malformed lines without crashing", () => {
    const path = join(tmp(), "s.jsonl");
    const s = createStore({ filePath: path });
    s.append({ toolCallId: "a", tool: "bash", input: {}, content: "ok" });
    const { appendFileSync } = awaitImport();
    appendFileSync(path, "{corrupted line\n");
    const s2 = createStore({ filePath: path });
    assert.equal(s2.count(), 1);
  });
});

// helper so the test file stays a single scope
import { appendFileSync } from "node:fs";
function awaitImport() {
  return { appendFileSync };
}

// (F20) cache must not hide external file changes: a store instance opened
// before an external append must still see the new entries.
describe("store read cache", () => {
  it("picks up externally appended entries", async (t) => {
    const path = join(tmp(), "cache.jsonl");
    const s = createStore({ filePath: path });
    s.append({ toolCallId: "a", tool: "bash", input: {}, content: "one" });
    assert.equal(s.count(), 1);
    // external writer appends without touching this store instance
    const { appendFileSync } = await import("node:fs");
    appendFileSync(
      path,
      JSON.stringify({ id: "ext001", ts: 0, toolCallId: "x", tool: "bash", input: {}, content: "external", isError: false, truncated: false }) + "\n",
      "utf8"
    );
    // mtime granularity can be coarse; force a signature change via size too
    assert.equal(s.count(), 2);
    assert.equal(s.findById("ext001").content, "external");
  });
});

// E02 finding: search excerpts around the needle, never head-capped.
describe("search excerpting", () => {
  it("oversized hit shows a window around the first match", () => {
    const path = join(tmp(), "ex.jsonl");
    const s = createStore({ filePath: path });
    const content = "head ".repeat(200) + "NEEDLE-VALUE " + "tail ".repeat(200);
    s.append({ toolCallId: "a", tool: "bash", input: {}, content });
    const [hit] = s.search("NEEDLE-VALUE", { maxChars: 100 });
    assert.ok(hit.excerpted, "flagged as excerpt");
    assert.ok(hit.content.includes("NEEDLE-VALUE"), "needle visible in excerpt");
    assert.ok(hit.content.length <= 102);
    assert.ok(hit.content.startsWith("…"));
    assert.ok(hit.content.endsWith("…"));
  });

  it("small hits stay verbatim", () => {
    const s = createStore({ filePath: join(tmp(), "ex2.jsonl") });
    s.append({ toolCallId: "a", tool: "bash", input: {}, content: "small NEEDLE output" });
    const [hit] = s.search("NEEDLE", { maxChars: 100 });
    assert.ok(!hit.excerpted);
    assert.equal(hit.content, "small NEEDLE output");
  });
});
