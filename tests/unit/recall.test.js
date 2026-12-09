import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../../src/store.js";
import { recall } from "../../src/recall.js";

const tmp = () => mkdtempSync(join(tmpdir(), "photon-recall-"));

function store() {
  const s = createStore({ filePath: join(tmp(), "s.jsonl") });
  const a = s.append({ toolCallId: "c1", tool: "bash", input: {}, content: "alpha\nexit code 1" });
  const b = s.append({ toolCallId: "c2", tool: "bash", input: {}, content: "beta\nexit code 2" });
  return { s, a, b };
}

describe("recall — validation (trust boundary)", () => {
  it("requires id or query", () => {
    const { s } = store();
    assert.throws(() => recall(s, {}, { retrievalChars: 2048 }), /id or query/);
  });

  it("rejects non-string id / query", () => {
    const { s } = store();
    assert.throws(() => recall(s, { id: 42 }, { retrievalChars: 2048 }), /string/);
    assert.throws(() => recall(s, { query: { evil: true } }, { retrievalChars: 2048 }), /string/);
  });

  it("bounds oversized query input", () => {
    const { s } = store();
    assert.throws(() => recall(s, { query: "q".repeat(5000) }, { retrievalChars: 2048 }), /too long/);
  });

  it("rejects invalid offset / limit", () => {
    const { s, a } = store();
    assert.throws(() => recall(s, { id: a.id, offset: -1 }), /offset/);
    assert.throws(() => recall(s, { id: a.id, offset: 1.5 }), /offset/);
    assert.throws(() => recall(s, { id: a.id, limit: 0 }), /limit/);
  });

  it("recall is read-only: store unchanged after recall", () => {
    const { s } = store();
    const before = s.count();
    recall(s, { query: "exit" }, { retrievalChars: 2048 });
    recall(s, { id: "nonexist" }, { retrievalChars: 2048 });
    assert.equal(s.count(), before);
  });
});

describe("recall — output shape", () => {
  it("both id and query yields id-first behavior", () => {
    const { s, b } = store();
    const reply = recall(s, { id: b.id, query: "alpha" }, { retrievalChars: 2048 });
    assert.ok(reply.text.includes("beta")); // id wins
    assert.ok(!reply.text.includes("alpha"));
  });

  it("query hit with id hint per match", () => {
    const { s, a } = store();
    const reply = recall(s, { query: "alpha" }, { retrievalChars: 2048 });
    assert.ok(reply.text.includes(`id:"${a.id}"`));
    assert.ok(reply.text.toLowerCase().includes("verbatim"));
  });

  it("no match yields an explicit miss, not empty string", () => {
    const { s } = store();
    const reply = recall(s, { query: "zzz" }, { retrievalChars: 2048 });
    assert.ok(reply.text.toLowerCase().includes("no match"));
  });
});

describe("recall — completeness contract (C02, F02)", () => {
  it("complete capture reports captureComplete and verbatim", () => {
    const { s, a } = store();
    const reply = recall(s, { id: a.id });
    assert.equal(reply.meta.captureComplete, true);
    assert.equal(reply.meta.verbatim, true);
    assert.equal(reply.meta.retrievalComplete, true);
    assert.ok(reply.text.includes("capture complete"));
  });

  it("truncated capture is labeled, never passed off as complete", () => {
    const s = createStore({ filePath: join(tmp(), "t.jsonl"), maxEntryBytes: 50 });
    const entry = s.append({ toolCallId: "c", tool: "bash", input: {}, content: "x".repeat(500) });
    const reply = recall(s, { id: entry.id });
    assert.equal(reply.meta.captureComplete, false);
    assert.equal(reply.meta.storedLength, 50);
    assert.ok(reply.text.includes("capture incomplete"));
  });

  it("unbounded id recall is gone: default page is capped (F18)", () => {
    const s = createStore({ filePath: join(tmp(), "big.jsonl") });
    const entry = s.append({ toolCallId: "c", tool: "bash", input: {}, content: "y".repeat(100000) });
    const reply = recall(s, { id: entry.id });
    assert.equal(reply.meta.returnedLength, 2048);
    assert.equal(reply.meta.nextOffset, 2048);
    assert.ok(reply.text.includes("next page"));
  });

  it("pagination concatenates to the exact original", () => {
    const s = createStore({ filePath: join(tmp(), "p.jsonl") });
    const content = "chunk 0\nchunk 1\nchunk 2\n" + "z".repeat(5000);
    const entry = s.append({ toolCallId: "c", tool: "bash", input: {}, content });
    let offset = 0;
    let assembled = "";
    let pages = 0;
    for (;;) {
      const r = recall(s, { id: entry.id, offset, limit: 300 });
      if (!r.meta.found) throw new Error("miss");
      assembled += r.text.split("\n").slice(1, -1).join("\n");
      pages++;
      if (r.meta.nextOffset === null) break;
      offset = r.meta.nextOffset;
    }
    assert.equal(assembled, content);
    assert.ok(pages > 1);
  });

  it("pagination never splits a surrogate pair", () => {
    const s = createStore({ filePath: join(tmp(), "u.jsonl") });
    const entry = s.append({ toolCallId: "c", tool: "bash", input: {}, content: "a".repeat(99) + "𝕏" + "b".repeat(50) });
    const p1 = recall(s, { id: entry.id, offset: 0, limit: 100 });
    const p2 = recall(s, { id: entry.id, offset: p1.meta.nextOffset, limit: 100 });
    // high surrogate not left dangling at page end
    const p1Body = p1.text.split("\n").slice(1, -1).join("\n");
    assert.ok(!/[\ud800-\udbff]$/.test(p1Body));
    assert.equal(p1Body + p2.text.split("\n").slice(1, -1).join("\n"), "a".repeat(99) + "𝕏" + "b".repeat(50));
  });
});
