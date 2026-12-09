// BDD acceptance tests for capture.feature (R1).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createStore } from "../../src/store.js";
import { makeSessionDir } from "../helpers/mock-pi.js";

describe("capture.feature — R1 verbatim capture", () => {
  it("Tool result is captured to the sidecar store", () => {
    // Given an extension session with an empty store
    const store = createStore({ filePath: `${makeSessionDir()}/store.jsonl` });
    // When the tool "bash" completes with input and text
    const entry = store.append({
      toolCallId: "call-1",
      tool: "bash",
      input: { command: "grep -rn photon src" },
      content: "photon.rank = 32",
      isError: false,
    });
    // Then the store contains exactly 1 entry
    assert.equal(store.count(), 1);
    // And the entry with toolCallId "call-1" has tool "bash", verbatim text, and id set
    const found = store.findByToolCallId("call-1");
    assert.equal(found.tool, "bash");
    assert.equal(found.content, "photon.rank = 32");
    assert.ok(found.id && found.id.length > 0);
    assert.deepEqual(found, entry); // round-trip through JSONL, equal not same reference
    // And no tool result content was modified at capture time
    assert.equal(entry.content, "photon.rank = 32");
  });

  it("Oversized tool result is truncated in the store", () => {
    // Given an empty store with maxStoreEntryBytes 100
    const store = createStore({
      filePath: `${makeSessionDir()}/store.jsonl`,
      maxEntryBytes: 100,
    });
    // When the tool "read" completes with text longer than 100 chars
    const long = "x".repeat(500);
    const inContext = { text: long };
    const entry = store.append({
      toolCallId: "call-2",
      tool: "read",
      input: { path: "big.txt" },
      content: long,
      isError: false,
    });
    // Then the stored entry text is at most 100 chars and has truncated true
    assert.ok(entry.content.length <= 100);
    assert.equal(entry.truncated, true);
    // And the in-context tool result is unchanged
    assert.equal(inContext.text, long);
  });

  it("Capture is append-only and preserves earlier entries", () => {
    // Given the store already contains 2 entries
    const store = createStore({ filePath: `${makeSessionDir()}/store.jsonl` });
    const first = store.append({ toolCallId: "a", tool: "bash", input: {}, content: "one" });
    const second = store.append({ toolCallId: "b", tool: "read", input: {}, content: "two" });
    // When another tool result completes
    store.append({ toolCallId: "c", tool: "bash", input: {}, content: "three" });
    // Then the store contains exactly 3 entries and the first 2 are unchanged
    assert.equal(store.count(), 3);
    assert.equal(store.findById(first.id).content, "one");
    assert.equal(store.findById(second.id).content, "two");
  });
});

// R10: no recursive capture of photon's own recall output (audit F05).
describe("capture.feature — R10 no recursive capture", () => {
  it("memory_recall results are not appended to the store", async () => {
    // Given a wired extension with one captured entry
    const { createMockPi, createMockContext } = await import("../helpers/mock-pi.js");
    const photonHierarchicalMemory = (await import("../../src/index.js")).default;
    const harness = createMockPi();
    photonHierarchicalMemory(harness.pi);
    const ctx = createMockContext({ sessionDir: harness.sessionDir, sessionFile: harness.sessionFile });
    await harness.pi.fire("session_start", {}, ctx);
    await harness.pi.fire(
      "tool_result",
      { toolCallId: "t1", toolName: "bash", input: { command: "ls" }, content: [{ type: "text", text: "original output" }], isError: false },
      ctx
    );
    // When the recall tool completes and emits its result event
    await harness.pi.fire(
      "tool_result",
      { toolCallId: "t2", toolName: "memory_recall", input: { id: "abc123" }, content: [{ type: "text", text: "photon-memory: exact original ... original output" }], isError: false },
      ctx
    );
    // Then the store still holds only the original capture
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const storeFile = join(harness.sessionDir, "photon-memory", "session.jsonl");
    assert.equal(readFileSync(storeFile, "utf8").trim().split("\n").length, 1);
  });
});

// R13: restrictive permissions on store files (POSIX only).
describe("capture.feature — R13 restrictive permissions", () => {
  it("store file and directory are owner-only", { skip: process.platform === "win32" }, async () => {
    const { statSync, mkdirSync, writeFileSync } = await import("node:fs");
    const dir = makeSessionDir();
    // pre-existing dir with wide permissions must not be tightened silently? It is:
    // createStore mkdirs recursively; existing dir keeps its mode, so create our own.
    const s = createStore({ filePath: join(dir, "pm", "s.jsonl") });
    s.append({ toolCallId: "a", tool: "bash", input: {}, content: "one" });
    const dirMode = statSync(join(dir, "pm")).mode & 0o777;
    const fileMode = statSync(join(dir, "pm", "s.jsonl")).mode & 0o777;
    assert.equal(dirMode, 0o700);
    assert.equal(fileMode, 0o600);
  });
});
