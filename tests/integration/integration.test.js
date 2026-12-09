// Integration test: the extension (src/index.js) wired into a mock pi
// harness, exercising the full flow — config load, capture, projection,
// recall tool, anti-fabrication rules, stats command.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createMockPi, createMockContext } from "../helpers/mock-pi.js";
import photonHierarchicalMemory from "../../src/index.js";
import { estimateTokens } from "../../src/estimator.js";

const est = estimateTokens;

function userMsg(text) {
  return { role: "user", content: [{ type: "text", text }] };
}
function assistantMsg(text, toolCallIds) {
  return { role: "assistant", content: [{ type: "text", text }], toolCallIds };
}
function toolResultMsg(text, toolCallId, toolName = "bash", isError = false) {
  return { role: "toolResult", toolCallId, toolName, isError, content: [{ type: "text", text }] };
}

describe("integration — full session flow through the extension", () => {
  let harness, ctx;

  beforeEach(() => {
    harness = createMockPi();
    photonHierarchicalMemory(harness.pi);
    ctx = createMockContext({ sessionDir: harness.sessionDir, sessionFile: harness.sessionFile });
  });

  it("session flow: capture → project → recall → stats → rules", async () => {
    // small budgets so old content actually crosses into the digest zone
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(harness.sessionDir, ".pi"), { recursive: true });
    writeFileSync(
      join(harness.sessionDir, ".pi", "photon-memory.json"),
      JSON.stringify({ keepRecentTokens: 10, toolContextTokens: 20 })
    );
    // session_start loads config, no errors
    await harness.pi.fire("session_start", {}, ctx);
    assert.equal(ctx.ui.lastNotification, undefined, "no config errors expected");

    // three tool results are captured verbatim (R1)
    for (const [id, text] of [["t1", "alpha result ".repeat(300)], ["t2", "beta result ".repeat(300)], ["t3", "gamma recent"]]) {
      await harness.pi.fire(
        "tool_result",
        { toolCallId: id, toolName: "bash", input: { command: `run ${id}` }, content: [{ type: "text", text }], isError: false },
        ctx
      );
    }
    const storeFile = join(harness.sessionDir, "photon-memory", "session.jsonl");
    assert.ok(existsSync(storeFile), "store created under session dir");
    assert.equal(readFileSync(storeFile, "utf8").trim().split("\n").length, 3);

    // projection: big old results digested, recent kept (R2, R3)
    const messages = [
      userMsg("old user message"),
      assistantMsg("old assistant text", ["t1"]),
      toolResultMsg("alpha result ".repeat(300), "t1"),
      toolResultMsg("beta result ".repeat(300), "t2"),
      userMsg("recent user question"),
      toolResultMsg("gamma recent", "t3"),
    ];
    const contextEvent = await harness.pi.fire("context", { messages }, ctx);
    assert.ok(contextEvent && contextEvent.messages, "projection returned a new message list");
    const out = contextEvent.messages;
    // R16/E05: old digested exchanges collapse into one L2 manifest; the
    // verbatim tail (recent user + gamma result) survives untouched.
    assert.equal(out.length, 4, "L2: digested span collapsed");
    assert.equal(out[3].content[0].text, "gamma recent", "R2: newest verbatim");
    assert.ok(out[1].content[0].text.startsWith("⟨photon:manifest"), "R16: manifest replaces old digests");
    assert.ok(out[1].content[0].text.includes("ids:"), "R16: manifest lists store ids");
    assert.equal(out[0].content[0].text, "old user message", "R11: user message verbatim");
    assert.equal(out[2].content[0].text, "recent user question", "R2: recent user verbatim");

    // second projection of the projected context: manifests are stable, no churn
    const second = await harness.pi.fire("context", { messages: out }, ctx);
    assert.equal(second, undefined, "manifests and verbatim tail are stable across projections");

    // recall tool returns the exact original (R5), reachable from the manifest
    const tool = harness.pi.getTool("memory_recall");
    assert.ok(tool, "memory_recall registered");
    const digestText = out[1].content[0].text;
    const idMatch = digestText.match(/ids:.*?([0-9a-f]{6})/);
    assert.ok(idMatch, "manifest carries a store id");
    const result = await tool.execute("rc", { id: idMatch[1] }, undefined, undefined, ctx);
    assert.ok(result.content[0].text.includes("exact original"));
    assert.ok(result.content[0].text.includes("alpha result"), "verbatim content of the digested result returned");

    // anti-fabrication rules appended once (R6)
    const run1 = await harness.pi.fire("before_agent_start", { systemPrompt: "BASE" }, ctx);
    assert.ok(run1.systemPrompt.startsWith("BASE"));
    assert.ok(run1.systemPrompt.includes("lossy") && run1.systemPrompt.includes("memory_recall"));
    const run2 = await harness.pi.fire("before_agent_start", { systemPrompt: run1.systemPrompt }, ctx);
    assert.equal(run2, undefined, "idempotent: no duplicate rules");
    assert.equal(run2?.systemPrompt?.split("photon-memory rules").length ?? 1, 1);

    // stats command reports without modifying anything (R8)
    const report = await harness.pi.runCommand("photon-stats", "", ctx);
    assert.ok(report.includes("tokensBefore") && report.includes("savedTokens"));
    assert.ok(Number(report.match(/savedTokens \(cumulative\): (\d+)/)?.[1]) > 0);
    assert.ok(report.includes("store entries: 3"));
    assert.deepEqual(ctx.sessionManager.getEntries(), [], "session untouched by stats");
  });

  it("disabled config: no capture, no projection, no rules", async () => {
    // config is loaded from .pi/photon-memory.json under cwd
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(harness.sessionDir, ".pi"), { recursive: true });
    writeFileSync(join(harness.sessionDir, ".pi", "photon-memory.json"), JSON.stringify({ enabled: false }));
    await harness.pi.fire("session_start", {}, ctx);
    assert.equal(ctx.ui.lastNotification, undefined, "valid config → no notify");

    await harness.pi.fire(
      "tool_result",
      { toolCallId: "t1", toolName: "bash", input: {}, content: [{ type: "text", text: "x" }], isError: false },
      ctx
    );
    assert.equal(existsSync(join(harness.sessionDir, "photon-memory", "session.jsonl")), false, "no store when disabled");

    const contextEvent = await harness.pi.fire("context", { messages: [userMsg("hi")] }, ctx);
    assert.equal(contextEvent, undefined, "no projection when disabled");
  });

  it("untrusted project: config ignored, extension still works with defaults", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(harness.sessionDir, ".pi"), { recursive: true });
    writeFileSync(join(harness.sessionDir, ".pi", "photon-memory.json"), JSON.stringify({ keepRecentTokens: 1 }));
    const untrusted = createMockContext({
      sessionDir: harness.sessionDir,
      sessionFile: harness.sessionFile,
      trusted: false,
    });
    await harness.pi.fire("session_start", {}, untrusted);

    // bad value in untrusted file must NOT leak into effective config
    await harness.pi.fire(
      "tool_result",
      { toolCallId: "t1", toolName: "bash", input: {}, content: [{ type: "text", text: "x".repeat(100) }], isError: false },
      untrusted
    );
    const event = await harness.pi.fire(
      "context",
      { messages: [toolResultMsg("x".repeat(100), "t1"), userMsg("recent")] },
      untrusted
    );
    // with default keepRecentTokens 6000 everything stays verbatim
    assert.equal(event, undefined, "defaults (not project overrides) applied for untrusted project");
  });

  it("ephemeral session: capture and projection no-op instead of crashing", async () => {
    // Given a context whose session file is undefined (ephemeral session)
    const ephemeral = createMockContext({
      sessionDir: harness.sessionDir,
      sessionFile: undefined,
    });
    await harness.pi.fire("session_start", {}, ephemeral);
    // When a tool result is captured
    const captured = await harness.pi.fire(
      "tool_result",
      { toolCallId: "t1", toolName: "bash", input: {}, content: [{ type: "text", text: "x" }], isError: false },
      ephemeral
    );
    // Then the handler does not throw and nothing is stored
    assert.equal(captured, undefined);
    assert.equal(existsSync(join(harness.sessionDir, "photon-memory")), false, "no store directory for ephemeral session");
    // And recall reports the empty store instead of crashing
    const tool = harness.pi.getTool("memory_recall");
    const recalled = await tool.execute("rc", { query: "x" }, undefined, undefined, ephemeral);
    assert.ok(recalled.content[0].text.includes("ephemeral"));
  });

  it("capture failure fails open with a warning, never crashes (R13)", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const tmp = mkdtempSync(join(tmpdir(), "photon-fail-"));
    // make the session dir unreachable: parent path is a regular file
    writeFileSync(join(tmp, "blocker"), "not a directory");
    const broken = createMockContext({ sessionDir: join(tmp, "blocker", "s"), sessionFile: join(tmp, "blocker", "s", "session.jsonl") });
    await harness.pi.fire("session_start", {}, broken);
    // capture fails open: no throw, bounded warning, nothing stored
    const out = await harness.pi.fire(
      "tool_result",
      { toolCallId: "t1", toolName: "bash", input: {}, content: [{ type: "text", text: "x" }], isError: false },
      broken
    );
    assert.equal(out, undefined, "handler does not throw");
    assert.ok(broken.ui.lastNotification.includes("capture failed"), "bounded warning shown");
    // projection also fails open: context returned unmodified
    const ctx2 = await harness.pi.fire("context", { messages: [toolResultMsg("x".repeat(100), "t1"), userMsg("recent")] }, broken);
    assert.equal(ctx2, undefined, "unmodified context on projection failure");
    assert.ok(broken.ui.lastNotification.includes("projection failed"), "projection warning shown");
  });

  it("native compaction: archive route announced, compaction untouched (R17)", async () => {
    // given a session with captured entries
    await harness.pi.fire("session_start", {}, ctx);
    await harness.pi.fire(
      "tool_result",
      { toolCallId: "t1", toolName: "bash", input: {}, content: [{ type: "text", text: "stored output" }], isError: false },
      ctx
    );
    // when pi's native compaction completes
    const out = await harness.pi.fire("session_compact", { reason: "manual" }, ctx);
    // then the extension does not interfere and announces the route
    assert.equal(out, undefined, "extension never cancels or replaces compaction");
    assert.ok(ctx.ui.lastNotification.includes("archive retained"));
    assert.ok(ctx.ui.lastNotification.includes("memory_recall"));
    // and a compaction summary (not a tool result) would never be captured
    const storeFile = join(harness.sessionDir, "photon-memory", "session.jsonl");
    assert.equal(readFileSync(storeFile, "utf8").trim().split("\n").length, 1, "summary not captured");
  });
});
