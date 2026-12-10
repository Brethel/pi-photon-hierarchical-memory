// BDD acceptance tests for recall (R5), config (R7), stats (R8),
// store-safety (R9).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore } from "../../src/store.js";
import { recall } from "../../src/recall.js";
import { loadConfig, DEFAULT_CONFIG } from "../../src/config.js";
import { makeSessionDir } from "../helpers/mock-pi.js";

describe("recall.feature — R5", () => {
  function store() {
    return createStore({ filePath: `${makeSessionDir()}/store.jsonl` });
  }

  it("Recall by id returns the exact original", () => {
    // Given a store containing entry id with verbatim text
    const s = store();
    const entry = s.append({
      toolCallId: "c1",
      tool: "bash",
      input: {},
      content: "line one\nexit code 3",
    });
    // When memory_recall is called with that id
    const reply = recall(s, { id: entry.id }, { retrievalChars: 2048 });
    // Then the reply contains exactly the original text
    assert.ok(reply.text.includes("line one\nexit code 3"));
    // And states it is the exact original
    assert.ok(reply.text.toLowerCase().includes("exact original"));
  });

  it("Recall by query returns bounded verbatim matches, newest first", () => {
    // Given a store with 3 matching entries and 1 non-matching entry
    const s = store();
    const m1 = s.append({ toolCallId: "a", tool: "bash", input: {}, content: "exit code 1 alpha" });
    const m2 = s.append({ toolCallId: "b", tool: "bash", input: {}, content: "nothing here" });
    const m3 = s.append({ toolCallId: "c", tool: "bash", input: {}, content: "exit code 2 beta" });
    const m4 = s.append({ toolCallId: "d", tool: "bash", input: {}, content: "exit code 4 gamma" });
    // When memory_recall is called with query "exit code"
    const reply = recall(s, { query: "exit code" }, { retrievalChars: 2048 });
    // Then every matching entry id in newest-first order, no non-matching
    const idx = (e) => reply.text.indexOf(e.id);
    assert.ok(idx(m4) >= 0 && idx(m3) >= 0 && idx(m1) >= 0);
    assert.ok(idx(m4) < idx(m3) && idx(m3) < idx(m1));
    assert.ok(!reply.text.includes("nothing here"));
    // And matches are verbatim capped at the retrieval budget
    const big = s.append({ toolCallId: "e", tool: "read", input: {}, content: "exit code 5 " + "x".repeat(5000) });
    const capped = recall(s, { query: "exit code" }, { retrievalChars: 300 });
    assert.ok(capped.text.includes(big.id));
    assert.ok(capped.text.length < 5000);
  });

  it("Recall with unknown id reports the miss without guessing", () => {
    // Given a store without that id
    const s = store();
    // When called
    const reply = recall(s, { id: "zzzzzz" }, { retrievalChars: 2048 });
    // Then miss is reported, no content listed
    assert.ok(reply.text.includes("not in store") || reply.text.toLowerCase().includes("not found"));
    assert.equal(reply.text.includes("exact original"), false);
  });
});

describe("config.feature — R7", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "photon-cfg-"));

  it("Defaults are used without config files", () => {
    const { config } = loadConfig({ projectTrusted: true });
    assert.equal(config.keepRecentTokens, 6000);
    assert.equal(config.toolContextTokens, 3000);
    assert.equal(config.chunkTokens, 2048);
    assert.equal(config.digestMaxTokens, 60);
  });

  it("Project config overrides defaults for a trusted project", () => {
    const dir = tmp();
    writeFileSync(join(dir, "photon-memory.json"), JSON.stringify({ keepRecentTokens: 1000 }));
    const { config } = loadConfig({ projectPath: join(dir, "photon-memory.json"), projectTrusted: true });
    assert.equal(config.keepRecentTokens, 1000);
    assert.equal(config.toolContextTokens, DEFAULT_CONFIG.toolContextTokens);
  });

  it("Invalid budgets are rejected with a clear error", () => {
    const dir = tmp();
    writeFileSync(join(dir, "photon-memory.json"), JSON.stringify({ keepRecentTokens: -5 }));
    const { config, errors } = loadConfig({ projectPath: join(dir, "photon-memory.json"), projectTrusted: true });
    assert.ok(errors.some((e) => e.includes("keepRecentTokens")));
    assert.equal(config.keepRecentTokens, DEFAULT_CONFIG.keepRecentTokens);
  });

  it("Project config is not read from untrusted projects", () => {
    const dir = tmp();
    const file = join(dir, "photon-memory.json");
    writeFileSync(file, JSON.stringify({ keepRecentTokens: 1000 }));
    const { config } = loadConfig({ projectPath: file, projectTrusted: false });
    assert.equal(config.keepRecentTokens, DEFAULT_CONFIG.keepRecentTokens);
    assert.ok(existsSync(file)); // file untouched
  });
});

describe("store-safety.feature — R9", () => {
  it("Store lives inside the session directory", () => {
    const sessionDir = makeSessionDir();
    const store = createStore({ filePath: join(sessionDir, "photon-memory", "test-session.jsonl") });
    store.append({ toolCallId: "a", tool: "bash", input: {}, content: "x" });
    assert.ok(store.filePath.startsWith(sessionDir));
    assert.ok(existsSync(store.filePath));
  });

  it("Search treats query as literal text and returns only stored text", () => {
    const s = createStore({ filePath: `${makeSessionDir()}/store.jsonl` });
    s.append({ toolCallId: "a", tool: "bash", input: {}, content: "seen ../../etc/passwd in logs" });
    const reply = recall(s, { query: "passwd" }, { retrievalChars: 2048 });
    assert.ok(reply.text.includes("seen ../../etc/passwd in logs"));
    // Only stored content is echoed; nothing else is read from disk
    assert.ok(!reply.text.includes("root:"));
  });
});

// C02/F02+F18: honest completeness labels and bounded pagination.
describe("recall.feature — R12 completeness and pagination", () => {
  it("Truncated capture is labeled in reply and meta", () => {
    const s = createStore({ filePath: `${makeSessionDir()}/store.jsonl`, maxEntryBytes: 40 });
    const entry = s.append({ toolCallId: "c1", tool: "bash", input: {}, content: "x".repeat(400) });
    const reply = recall(s, { id: entry.id }, { retrievalChars: 2048 });
    assert.equal(reply.meta.captureComplete, false);
    assert.ok(reply.text.includes("capture incomplete"));
  });

  it("Oversized original is paginated and pages reassemble exactly", () => {
    const s = createStore({ filePath: `${makeSessionDir()}/store.jsonl` });
    const content = "head\n" + "t".repeat(10000) + "\ntail";
    const entry = s.append({ toolCallId: "c1", tool: "bash", input: {}, content });
    let offset = 0;
    let assembled = "";
    do {
      const r = recall(s, { id: entry.id, offset, limit: 500 }, { retrievalChars: 2048 });
      assert.equal(r.meta.captureComplete, true);
      assembled += r.text.split("\n").slice(1, -1).join("\n");
      offset = r.meta.nextOffset;
    } while (offset !== null);
    assert.equal(assembled, content);
  });
});

// C04/F04: default search is restricted to the active branch ancestry (R14).
describe("recall.feature — R14 active-ancestry search", () => {
  it("Search excludes records captured under an abandoned branch", () => {
    const s = createStore({ filePath: `${makeSessionDir()}/store.jsonl` });
    const main = s.append({ toolCallId: "m1", tool: "bash", input: {}, content: "contradictory result main", leafId: "leaf-main" });
    const side = s.append({ toolCallId: "s1", tool: "bash", input: {}, content: "contradictory result side", leafId: "leaf-side" });
    // When the main branch is active
    const ancestry = new Set(["leaf-main"]);
    const reply = recall(s, { query: "contradictory result" }, { ancestry });
    // Then only the active-branch record is returned
    assert.ok(reply.text.includes(main.id));
    assert.ok(!reply.text.includes(side.id));
    // And explicit id lookup still finds the other branch's record (opt-in)
    const byId = recall(s, { id: side.id }, { ancestry });
    assert.ok(byId.text.includes("contradictory result side"));
  });
});

// E01: machine-readable stats with lifecycle counters.
describe("stats.feature — E01 json accounting", () => {
  it("json mode reports counters without raw tool content", async () => {
    const { createMockPi, createMockContext } = await import("../helpers/mock-pi.js");
    const photonHierarchicalMemory = (await import("../../src/index.js")).default;
    const harness = createMockPi();
    photonHierarchicalMemory(harness.pi);
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(harness.sessionDir, ".pi"), { recursive: true });
    writeFileSync(join(harness.sessionDir, ".pi", "photon-memory.json"), JSON.stringify({ keepRecentTokens: 10, toolContextTokens: 10 }));
    const ctx = createMockContext({ sessionDir: harness.sessionDir, sessionFile: harness.sessionFile });
    await harness.pi.fire("session_start", {}, ctx);
    await harness.pi.fire(
      "tool_result",
      { toolCallId: "t1", toolName: "bash", input: {}, content: [{ type: "text", text: "SECRET-ISH OUTPUT " + "x".repeat(600) }], isError: false },
      ctx
    );
    const tool = harness.pi.getTool("memory_recall");
    await tool.execute("rc", { query: "nonexistent-query" }, undefined, undefined, ctx);
    await harness.pi.fire("context", { messages: [
      { role: "user", content: [{ type: "text", text: "old" }] },
      { role: "assistant", content: [{ type: "text", text: "y".repeat(600) }] },
      { role: "toolResult", toolCallId: "t1", toolName: "bash", isError: false, content: [{ type: "text", text: "x".repeat(600) }] },
      { role: "user", content: [{ type: "text", text: "recent" }] },
    ] }, ctx);
    const json = await harness.pi.runCommand("photon-stats", "json", ctx);
    const report = JSON.parse(json);
    assert.equal(report.counters.captures, 1);
    assert.equal(report.counters.recallCalls, 1);
    assert.equal(report.counters.recallMisses, 1);
    assert.ok(report.counters.projections >= 1);
    assert.equal(typeof report.archiveBytes, "number");
    assert.ok(report.savedTokensCumulative > 0);
    // no raw tool content in the report
    assert.ok(!json.includes("SECRET-ISH OUTPUT"));
    assert.ok(!json.includes("x".repeat(50)));
  });
});

// E02: optional recall nudge rule, gated by config.
describe("anti-fabrication.feature — E02 recallNudge cue", () => {
  async function wiredHarness(configJson) {
    const { createMockPi, createMockContext } = await import("../helpers/mock-pi.js");
    const photonHierarchicalMemory = (await import("../../src/index.js")).default;
    const harness = createMockPi();
    photonHierarchicalMemory(harness.pi);
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(harness.sessionDir, ".pi"), { recursive: true });
    writeFileSync(join(harness.sessionDir, ".pi", "photon-memory.json"), configJson);
    const ctx = createMockContext({ sessionDir: harness.sessionDir, sessionFile: harness.sessionFile });
    await harness.pi.fire("session_start", {}, ctx);
    return { harness, ctx };
  }

  it("recallNudge true adds the recall-before-answering rule", async () => {
    const { harness, ctx } = await wiredHarness(JSON.stringify({ recallNudge: true }));
    const r = await harness.pi.fire("before_agent_start", { systemPrompt: "BASE" }, ctx);
    assert.ok(r.systemPrompt.includes("call memory_recall first"));
    assert.ok(r.systemPrompt.includes("digest marker"));
  });

  it("recallNudge false (default) keeps the base rules only", async () => {
    const { harness, ctx } = await wiredHarness(JSON.stringify({}));
    const r = await harness.pi.fire("before_agent_start", { systemPrompt: "BASE" }, ctx);
    assert.ok(r.systemPrompt.includes("memory_recall first"));
    assert.ok(!r.systemPrompt.includes("recall-before-answering") && !r.systemPrompt.includes("may come from older"));
  });
});
