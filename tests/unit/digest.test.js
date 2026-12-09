import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { digestToolResult, digestAssistantMessage, toolGist } from "../../src/digest.js";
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

// E03: tool-family-aware gists — deterministic, bounded, nothing invented.
describe("toolGist (E03)", () => {
  it("shell: command + truncation flags, no fabricated exit code", () => {
    assert.equal(toolGist("bash", { command: "npm test" }), "npm test");
    assert.equal(toolGist("bash", { command: "big" }, { truncation: { truncated: true } }), "big [output truncated]");
  });

  it("read: path + range + truncation", () => {
    assert.equal(toolGist("read", { path: "src/x.js" }), "src/x.js");
    assert.equal(toolGist("read", { path: "src/x.js", offset: 10, limit: 5 }), "src/x.js (offset 10, limit 5)");
    assert.equal(toolGist("read", { path: "p" }, { truncation: {} }), "p [content truncated]");
  });

  it("search: pattern and scope", () => {
    assert.equal(toolGist("grep", { pattern: "photon", path: "src" }), "/photon/ in src");
    assert.equal(toolGist("find", { pattern: "x" }), "/x/ in .");
  });

  it("mutate and generic families", () => {
    assert.equal(toolGist("edit", { path: "a.js" }), "edit a.js");
    assert.equal(toolGist("write", { path: "b.js" }), "write b.js");
    assert.equal(toolGist("custom", { query: "q" }), "q");
  });

  it("long commands are capped", () => {
    const g = toolGist("bash", { command: "c".repeat(200) });
    assert.ok(g.length <= 82);
    assert.ok(g.endsWith("…"));
  });
});
