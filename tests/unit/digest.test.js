import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { digestToolResult, digestUserMessage, digestAssistantMessage } from "../../src/digest.js";
import { estimateTokens } from "../../src/estimator.js";

const est = estimateTokens;

describe("digestToolResult", () => {
  const base = {
    id: "ab12cd",
    tool: "bash",
    inputGist: 'command: "grep -rn photon src"',
    outcome: "ok",
    body: "src/x.js:3: photon here\nsecond line",
  };

  it("contains marker, id, tool, gist, outcome, recall hint", () => {
    const d = digestToolResult({ ...base, maxTokens: 60, estimator: est });
    assert.ok(d.startsWith("⟨photon:digest id=ab12cd⟩"));
    assert.ok(d.includes("bash"));
    assert.ok(d.includes("grep -rn photon src"));
    assert.ok(d.includes("ok"));
    assert.ok(d.includes("memory_recall"));
    assert.ok(d.includes("lossy"));
  });

  it("body is bounded by maxTokens", () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${i} with padding text`).join("\n");
    const d = digestToolResult({ ...base, body: long, maxTokens: 60, estimator: est });
    // digest overall must stay small: marker+gist+body under 60 + overhead
    assert.ok(est(d) <= 60 + 40);
  });

  it("digests identical input to identical output (immutability)", () => {
    const a = digestToolResult({ ...base, maxTokens: 60, estimator: est });
    const b = digestToolResult({ ...base, maxTokens: 60, estimator: est });
    assert.equal(a, b);
  });

  it("error outcome appears in digest", () => {
    const d = digestToolResult({ ...base, outcome: "error", maxTokens: 60, estimator: est });
    assert.ok(d.includes("error"));
  });

  it("empty body produces a valid digest without crash", () => {
    const d = digestToolResult({ ...base, body: "", maxTokens: 60, estimator: est });
    assert.ok(d.startsWith("⟨photon:digest"));
    assert.ok(d.includes("memory_recall"));
  });
});

describe("digestUserMessage", () => {
  it("keeps the first line verbatim and marks lossy", () => {
    const d = digestUserMessage("First line stays\n" + "filler ".repeat(300), {
      maxTokens: 40,
      estimator: est,
    });
    assert.ok(d.startsWith("First line stays"));
    assert.ok(d.includes("⟨photon:digest"));
    assert.ok(est(d) <= 40 + 20);
  });

  it("single-line long message is truncated", () => {
    const d = digestUserMessage("w".repeat(5000), { maxTokens: 30, estimator: est });
    assert.ok(est(d) <= 30 + 20);
    // R4: user digest starts with the (budget-capped) first line, marker follows
    assert.ok(d.startsWith("w"));
    assert.ok(d.includes("⟨photon:digest"));
  });
});

describe("digestAssistantMessage", () => {
  it("summarizes text without fabricating beyond content", () => {
    const d = digestAssistantMessage("Did the refactor. Files touched: a.js, b.js\n" + "x".repeat(2000), {
      maxTokens: 40,
      estimator: est,
    });
    assert.ok(d.includes("⟨photon:digest"));
    assert.ok(d.includes("a.js, b.js"));
    assert.ok(est(d) <= 40 + 20);
  });
});
