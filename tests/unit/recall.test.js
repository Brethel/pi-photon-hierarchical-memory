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
    assert.ok(reply.includes("beta")); // id wins
    assert.ok(!reply.includes("alpha"));
  });

  it("query hit with id hint per match", () => {
    const { s, a } = store();
    const reply = recall(s, { query: "alpha" }, { retrievalChars: 2048 });
    assert.ok(reply.includes(`id:"${a.id}"`));
    assert.ok(reply.toLowerCase().includes("verbatim"));
  });

  it("no match yields an explicit miss, not empty string", () => {
    const { s } = store();
    const reply = recall(s, { query: "zzz" }, { retrievalChars: 2048 });
    assert.ok(reply.toLowerCase().includes("no match"));
  });
});
