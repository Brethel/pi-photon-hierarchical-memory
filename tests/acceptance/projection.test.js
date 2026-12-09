// BDD acceptance tests for recent-window (R2), tool-digests (R3),
// and structure-preservation (R4) features.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { projectMessages } from "../../src/project.js";
import { toView, applyViews } from "../../src/adapter.js";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { createStore } from "../../src/store.js";
import { makeSessionDir } from "../helpers/mock-pi.js";

const est = (t) => Math.max(1, Math.ceil(t.length / 4));

function msg(role, text, extra = {}) {
  return { role, text, ...extra };
}

describe("recent-window.feature — R2 verbatim recent window", () => {
  it("Recent messages stay verbatim", () => {
    // Given a conversation whose newest messages total less than keepRecentTokens
    const messages = [
      msg("user", "old message ".repeat(50)),
      msg("user", "recent one"),
      msg("assistant", "recent two"),
    ];
    // When the context is projected
    const { messages: out, stats } = projectMessages(messages, {
      estimator: est,
      config: DEFAULT_CONFIG,
      lookup: () => null,
    });
    // Then every message in the newest window is byte-identical
    assert.equal(out[1].text, "recent one");
    assert.equal(out[2].text, "recent two");
    // And the message count and order are unchanged
    assert.equal(out.length, 3);
    assert.equal(out[0].role, "user");
  });

  it("Budget boundary is respected, not approximated upward", () => {
    // Given a conversation where the last 2 messages exceed keepRecentTokens
    const messages = [
      msg("user", "old"),
      msg("assistant", "y".repeat(600)), // 150 tokens
      msg("user", "z".repeat(600)), // 150 tokens
    ];
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 200 };
    // When the context is projected
    const { messages: out } = projectMessages(messages, {
      estimator: est,
      config,
      lookup: () => null,
    });
    // Then the newest message is untouched
    assert.equal(out[2].text, "z".repeat(600));
    // And the message that pushes the total over budget is in the digest zone
    assert.ok(out[1].text.includes("⟨photon:digest"));
  });
});

describe("tool-digests.feature — R3 tool-result digests", () => {
  function setup(config = DEFAULT_CONFIG) {
    const store = createStore({ filePath: `${makeSessionDir()}/store.jsonl` });
    const entry = store.append({
      toolCallId: "call-old",
      tool: "bash",
      input: { command: "grep -rn photon src" },
      content: "src/x.js:3: photon here\nsecond line\n".repeat(40),
      isError: false,
    });
    const messages = [
      msg("user", "old user"),
      msg("assistant", "old assistant"),
      msg("toolResult", entry.content, {
        toolName: "bash",
        toolCallId: "call-old",
        isError: false,
      }),
      msg("user", "recent question"),
    ];
    return { store, entry, messages, config };
  }

  it("Old tool result beyond toolContextTokens is digested", () => {
    const { store, messages } = setup();
    // When the context is projected (small budget forces digest)
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30, toolContextTokens: 5 };
    const { messages: out } = projectMessages(messages, {
      estimator: est,
      config,
      lookup: (id) => store.findByToolCallId(id),
    });
    const digested = out[2];
    // Then its text starts with the marker
    assert.ok(digested.text.startsWith("⟨photon:digest"));
    // And contains id, tool name, input gist, outcome
    assert.ok(digested.text.includes("call-old") || /id=[0-9a-f]{6}/.test(digested.text));
    assert.ok(digested.text.includes("bash"));
    assert.ok(digested.text.includes("grep -rn photon src"));
    assert.ok(digested.text.includes("ok"));
    // And ends with a recall hint naming the same id
    assert.ok(digested.text.includes("memory_recall"));
    // And the digest body is at most digestMaxTokens
    const body = digested.text;
    assert.ok(est(body) <= 5 + 60 + 40); // marker+gist+body+hint bounded
  });

  it("Error results keep the error outcome in the digest", () => {
    const { store, messages } = setup();
    messages[2].isError = true;
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30, toolContextTokens: 5 };
    const { messages: out } = projectMessages(messages, {
      estimator: est,
      config,
      lookup: (id) => store.findByToolCallId(id),
    });
    // Then the digest contains the outcome "error"
    assert.ok(out[2].text.includes("error"));
  });

  it("Digests are stable across repeated projections", () => {
    const { store, messages } = setup();
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30, toolContextTokens: 5 };
    const args = { estimator: est, config, lookup: (id) => store.findByToolCallId(id) };
    // When projected twice
    const first = projectMessages(messages.map((m) => ({ ...m })), args).messages[2].text;
    const second = projectMessages(messages.map((m) => ({ ...m })), args).messages[2].text;
    // Then identical digest text
    assert.equal(first, second);
  });

  it("A tool result with no store entry stays verbatim, never digested (R13)", () => {
    const original = "some original output here ".repeat(60);
    const messages = [
      msg("user", "old user"),
      msg("toolResult", original, {
        toolName: "bash",
        toolCallId: "call-orphan",
        isError: false,
      }),
      msg("user", "recent"),
    ];
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30, toolContextTokens: 5 };
    // When projected with a lookup that finds nothing (capture failed/skipped)
    const { messages: out, stats } = projectMessages(messages, {
      estimator: est,
      config,
      lookup: () => null,
    });
    // Then the original stays verbatim — a digest would be unresolvable (F06)
    assert.equal(out[1].text, original);
    assert.equal(stats.digestedToolResults, 0);
  });
});

describe("structure-preservation.feature — R4", () => {
  it("Message skeleton is untouched", () => {
    const messages = [
      msg("user", "old user"),
      msg("assistant", "old assistant", { hasToolCall: true, toolCallIds: ["t1"] }),
      msg("toolResult", "result text ".repeat(80), {
        toolName: "bash",
        toolCallId: "t1",
      }),
      msg("assistant", "old follow-up"),
      msg("user", "recent"),
    ];
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30, toolContextTokens: 5 };
    const { messages: out } = projectMessages(messages, {
      estimator: est,
      config,
      lookup: () => null,
    });
    // Same length, same roles, same toolCallId sequence
    assert.equal(out.length, messages.length);
    assert.deepEqual(
      out.map((m) => m.role),
      messages.map((m) => m.role)
    );
    assert.deepEqual(
      out.map((m) => m.toolCallId ?? null),
      messages.map((m) => m.toolCallId ?? null)
    );
  });

  it("Old user messages stay verbatim (R11)", () => {
    const firstLine = "Refactor the auth module";
    const constraint = "NEVER delete files under src/legacy";
    const messages = [
      msg("user", `${firstLine}\nHere are details:\n${"detail ".repeat(200)}\n${constraint}`),
      msg("user", "recent"),
    ];
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30 };
    const { messages: out } = projectMessages(messages, {
      estimator: est,
      config,
      lookup: () => null,
    });
    // Whole message verbatim: binding constraints may sit on any line (C01/F01)
    assert.equal(out[0].text, messages[0].text);
    assert.ok(out[0].text.includes(constraint));
  });

  it("Assistant tool-call message is never orphaned", () => {
    const messages = [
      msg("assistant", "running the search", { hasToolCall: true, toolCallIds: ["t1"] }),
      msg("toolResult", "big result ".repeat(100), { toolName: "bash", toolCallId: "t1" }),
      msg("user", "recent"),
    ];
    const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30, toolContextTokens: 5 };
    const { messages: out } = projectMessages(messages, {
      estimator: est,
      config,
      lookup: () => null,
    });
    // Assistant still exists before its tool result, result digested not deleted
    assert.equal(out[0].role, "assistant");
    assert.ok(out[0].hasToolCall);
    assert.equal(out[1].role, "toolResult");
    assert.ok(out[1].text.length > 0);
  });
});

// C03/F03: provider message integrity under projection (full pipeline).
describe("provider message integrity (C03)", () => {
  const config = { ...DEFAULT_CONFIG, keepRecentTokens: 30, toolContextTokens: 5 };

  function project(messages, lookup = () => null) {
    const { views, piMessages } = toView(messages);
    const { messages: projected } = projectMessages(views, { estimator: est, config, lookup });
    applyViews(piMessages, projected);
    return piMessages;
  }

  it("Parallel tool calls keep their pairing and order", () => {
    const messages = [
      msg("assistant", "running two checks", { hasToolCall: true, toolCallIds: ["t1", "t2"] }),
      msg("toolResult", "r1 ".repeat(100), { toolName: "bash", toolCallId: "t1", isError: false }),
      msg("toolResult", "r2 ".repeat(100), { toolName: "bash", toolCallId: "t2", isError: false }),
      msg("user", "recent"),
    ];
    const lookup = (id) => ({ id: "s-" + id, tool: "bash", input: {}, content: "stored" });
    const { messages: out } = projectMessages(messages, { estimator: est, config, lookup });
    // skeleton preserved
    assert.deepEqual(out.map((m) => m.role), messages.map((m) => m.role));
    assert.deepEqual(out.map((m) => m.toolCallId ?? null), messages.map((m) => m.toolCallId ?? null));
    // both results digested (in store) but still present, ids intact
    assert.ok(out[1].text.includes("id=s-t1"));
    assert.ok(out[2].text.includes("id=s-t2"));
    // assistant still before both results
    assert.equal(out[0].role, "assistant");
  });

  it("Non-text content parts are never rewritten", () => {
    const image = { type: "image", data: "IMGDATA", mimeType: "image/png" };
    const messages = [
      msg("toolResult", "text output ".repeat(100), { toolName: "read", toolCallId: "t1", isError: false }),
      msg("user", "recent"),
    ];
    messages[0].content = [
      { type: "text", text: "text output ".repeat(100) },
      image,
    ];
    const lookup = (id) => ({ id: "s-t1", tool: "read", input: {}, content: "stored" });
    const out = project(messages, lookup);
    // image part untouched (byte-identical reference)
    assert.equal(out[0].content[1], image);
    // text part replaced by digest (in store → digestible)
    assert.ok(out[0].content[0].text.startsWith("⟨photon:digest"));
  });

  it("Mixed text parts of one message are merged into the digest, not dropped", () => {
    const messages = [
      msg("assistant", "part one", { content: [{ type: "text", text: "part one" }, { type: "text", text: "part two with detail" }] }),
      msg("user", "recent"),
    ];
    const out = project(messages);
    const digest = out[0].content[0].text;
    assert.ok(digest.includes("part one"));
    assert.ok(digest.includes("part two with detail"));
    assert.equal(out[0].content[1].text, "");
  });
});
