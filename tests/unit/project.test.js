import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { projectMessages, computeZones } from "../../src/project.js";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { estimateTokens } from "../../src/estimator.js";

const est = estimateTokens;
const cfg = { ...DEFAULT_CONFIG, keepRecentTokens: 50, toolContextTokens: 20, chunkTokens: 100, digestMaxTokens: 30 };

function msg(role, text, extra = {}) {
  return { role, text, ...extra };
}

describe("computeZones", () => {
  it("splits newest verbatim window from digest zone", () => {
    const messages = [
      msg("user", "a".repeat(400)), // 100 tokens
      msg("assistant", "b".repeat(400)), // 100
      msg("user", "c".repeat(160)), // 40 — fits within 50 budget with newest
    ];
    const zones = computeZones(messages, { estimator: est, config: cfg });
    // only the newest 40-token message fits the 50-token budget
    assert.equal(zones.verbatimStart, 2);
  });

  it("everything verbatim when total fits budget", () => {
    const messages = [msg("user", "short")];
    const zones = computeZones(messages, { estimator: est, config: cfg });
    assert.equal(zones.verbatimStart, 0);
    assert.equal(zones.digestStart, 0); // empty digest zone: start == end
  });
});

describe("projectMessages — walker rules", () => {
  it("empty conversation returns empty with zeroed stats", () => {
    const r = projectMessages([], { estimator: est, config: cfg, lookup: () => null });
    assert.equal(r.messages.length, 0);
    assert.equal(r.stats.tokensAfter, 0);
  });

  it("stats account tokensBefore and tokensAfter", () => {
    const messages = [
      msg("assistant", "x".repeat(2000)), // 500 tokens
      msg("user", "y".repeat(200)), // 50 tokens — over keepRecentTokens
    ];
    const r = projectMessages(messages, { estimator: est, config: cfg, lookup: () => null });
    assert.equal(r.stats.tokensBefore, 550);
    assert.ok(r.stats.tokensAfter < r.stats.tokensBefore);
    assert.ok(r.stats.savedTokens > 0);
  });

  it("tool results within toolContextTokens stay verbatim even in digest zone", () => {
    const messages = [
      msg("toolResult", "t".repeat(160), { toolName: "bash", toolCallId: "t1" }), // 40 tokens
      msg("user", "recent"),
    ];
    // keepRecentTokens small so message is in digest zone, but tool budget 40 covers it
    const config = { ...cfg, keepRecentTokens: 5, toolContextTokens: 40 };
    const { messages: out } = projectMessages(messages, { estimator: est, config, lookup: () => null });
    assert.equal(out[0].text, "t".repeat(160));
  });

  it("tool budget is consumed newest-first across multiple results", () => {
    const messages = [
      msg("toolResult", "a".repeat(160), { toolName: "bash", toolCallId: "t2" }), // 40 tok, newest
      msg("toolResult", "b".repeat(160), { toolName: "bash", toolCallId: "t1" }), // 40 tok, older
      msg("user", "recent"),
    ];
    const config = { ...cfg, keepRecentTokens: 5, toolContextTokens: 60 }; // 60 < 80 total
    // both results ARE in the store: only they may be digested (R13)
    const lookup = (id) => ({ id: "s-" + id, tool: "bash", input: {}, content: messages.find((m) => m.toolCallId === id).text });
    const { messages: out } = projectMessages(messages, { estimator: est, config, lookup });
    assert.equal(out[1].text, "b".repeat(160)); // newest result kept
    assert.ok(out[0].text.startsWith("⟨photon:digest")); // older result digested
  });

  it("does not mutate the input array or messages", () => {
    const messages = [
      msg("user", "x".repeat(2000)),
      msg("user", "recent"),
    ];
    const snapshot = JSON.stringify(messages);
    projectMessages(messages, { estimator: est, config: cfg, lookup: () => null });
    assert.equal(JSON.stringify(messages), snapshot);
  });

  it("skips projection when everything is verbatim", () => {
    const messages = [msg("user", "tiny")];
    const r = projectMessages(messages, { estimator: est, config: cfg, lookup: () => null });
    assert.equal(r.stats.changed, false);
    assert.equal(r.messages[0].text, "tiny");
  });

  it("assistant tool-call text is digested but message and toolCallIds survive", () => {
    const messages = [
      msg("assistant", "thinking text ".repeat(100), {
        hasToolCall: true,
        toolCallIds: ["t1", "t2"],
      }),
      msg("user", "recent"),
    ];
    const { messages: out } = projectMessages(messages, { estimator: est, config: cfg, lookup: () => null });
    assert.equal(out[0].role, "assistant");
    assert.deepEqual(out[0].toolCallIds, ["t1", "t2"]);
    assert.ok(out[0].text.includes("⟨photon:digest"));
  });
});

// C07/R15: budgets are targets; protection reported, overflow reported.
describe("budget accounting (R15)", () => {
  it("protectedTokens counts user content kept verbatim outside the window", () => {
    const messages = [
      msg("user", "u".repeat(800)), // 200 tokens, oldest
      msg("assistant", "a".repeat(800)), // 200, digested
      msg("user", "recent"),
    ];
    const config = { ...cfg, keepRecentTokens: 10, maxProjectedTokens: 1000 };
    const r = projectMessages(messages, { estimator: est, config, lookup: () => null });
    assert.equal(r.stats.protectedTokens, 200);
    assert.equal(r.stats.overflow, false);
  });

  it("overflow is reported, never silently weakened", () => {
    const messages = [
      msg("user", "u".repeat(1600)), // 400 tokens protected
      msg("assistant", "a".repeat(1600)), // digested to a small digest
      msg("user", "recent"),
    ];
    const config = { ...cfg, keepRecentTokens: 10, maxProjectedTokens: 100 };
    const r = projectMessages(messages, { estimator: est, config, lookup: () => null });
    assert.equal(r.stats.overflow, true);
    // and protection is intact despite overflow
    assert.equal(r.messages[0].text, messages[0].text);
  });

  it("no overflow check when maxProjectedTokens is null", () => {
    const messages = [msg("user", "u".repeat(1600)), msg("assistant", "a".repeat(1600)), msg("user", "recent")];
    const r = projectMessages(messages, { estimator: est, config: cfg, lookup: () => null });
    assert.equal(r.stats.overflow, false);
  });
});

// E06/R19: promotion hysteresis — newest digest-zone messages held verbatim.
describe("promotion hysteresis (E06)", () => {
  const messages = [
    msg("assistant", "a".repeat(2000)), // 500 tok, oldest
    msg("toolResult", "b".repeat(2000), { toolName: "bash", toolCallId: "t1" }), // 500
    msg("assistant", "c".repeat(2000)), // 500
    msg("toolResult", "d".repeat(2000), { toolName: "bash", toolCallId: "t2" }), // 500
    msg("user", "recent"),
  ];
  const store = [
    { id: "s1", tool: "bash", input: {}, content: "b".repeat(2000) },
    { id: "s2", tool: "bash", input: {}, content: "d".repeat(2000) },
  ];
  const lookup = (id) => store.find((s) => s.toolCallId === undefined ? true : s.id === "s" + id.slice(1));
  const base = { estimator: est, lookup: () => ({ id: "s-x", tool: "bash", input: {}, content: "stored" }) };
  const cfgHold = {
    ...cfg,
    keepRecentTokens: 10,
    toolContextTokens: 10,
    promotionHysteresis: true,
    promotionHoldMessages: 2,
  };

  it("holds the newest digest-zone messages verbatim", () => {
    const { messages: out } = projectMessages(messages, { ...base, config: cfgHold });
    // messages.length - 1 is the user (verbatim window); digest zone is 0..3.
    // hold=2 → indices 2,3 held verbatim; 0,1 promoted.
    assert.ok(out[0].text.includes("⟨photon:digest"));
    assert.ok(out[1].text.includes("⟨photon:digest"));
    assert.equal(out[2].text, "c".repeat(2000));
    assert.equal(out[3].text, "d".repeat(2000));
  });

  it("held messages promote in a batch once they age past the hold", () => {
    const grown = [
      ...messages,
      msg("user", "u".repeat(2000)), // pushes window: index 2,3 now beyond hold
      msg("user", "v".repeat(2000)),
    ];
    const { messages: out } = projectMessages(grown, { ...base, config: cfgHold });
    // hold covers the newest 2 digest-zone messages only; 2,3 promoted now
    assert.ok(out[2].text.includes("⟨photon:digest"));
    assert.ok(out[3].text.includes("⟨photon:digest"));
  });

  it("hysteresis off digests immediately", () => {
    const { messages: out } = projectMessages(messages, { ...base, config: { ...cfg, keepRecentTokens: 10, toolContextTokens: 10 } });
    assert.ok(out[2].text.includes("⟨photon:digest"));
    assert.ok(out[3].text.includes("⟨photon:digest"));
  });
});

// R19: the hold boundary moves in whole batches, not per message.
describe("promotion hysteresis batching (R19)", () => {
  it("boundary is anchored to index multiples", () => {
    const mk = (n) => Array.from({ length: n }, (_, i) => msg("assistant", `${"x".repeat(40)}${i}`));
    const cfgH = { ...cfg, keepRecentTokens: 10, promotionHysteresis: true, promotionHoldMessages: 4 };
    // verbatimStart = messages.length - 1 (only "recent" user in window)
    const msgs = [...mk(9), msg("user", "recent")]; // verbatimStart=9 → boundary floor(5/4)*4=4
    const { messages: out } = projectMessages(msgs, { estimator: est, config: cfgH, lookup: () => null });
    const digestedAt = out.map((m) => m.text.includes("⟨photon:digest"));
    // indices 0-3 digested, 4-8 held verbatim
    assert.ok(digestedAt.slice(0, 4).every(Boolean));
    assert.ok(digestedAt.slice(4).every((v) => !v));
  });
});
