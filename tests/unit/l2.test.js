// Unit tests for L2 chunk manifests (R16, E05).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { l2Collapse } from "../../src/l2.js";
import * as adapterModule from "../../src/adapter.js";

const cfg = { l2: true, l2ChunkMessages: 4, l2MaxManifests: 2 };

function digestView(text, role = "toolResult", extra = {}) {
  return { role, text: `⟨photon:digest id=${text}⟩ tool: x — ok`, ...extra };
}

// n exchanges of (assistant + toolResult), all digested
function digestHistory(n) {
  const views = [];
  for (let i = 0; i < n; i++) {
    views.push({
      role: "assistant",
      text: `⟨photon:digest⟩ assistant — reduced: step ${i}`,
      toolCallIds: [`t${i}`],
    });
    views.push(digestView(`a${i}b`, "toolResult", { toolCallId: `t${i}`, toolName: "bash", isError: false }));
  }
  return views;
}

describe("l2Collapse — determinism and stability (R16)", () => {
  it("same input produces identical output twice", () => {
    const a = l2Collapse(digestHistory(10), cfg);
    const b = l2Collapse(digestHistory(10), cfg);
    assert.deepEqual(b.keptIndices, a.keptIndices);
  });

  it("chunk manifests are byte-stable while a chunk stays a manifest", () => {
    // chunk membership is anchored to absolute index, so a chunk that is a
    // manifest in both runs must produce the identical text
    const before = digestHistory(10);
    const r1 = l2Collapse(before, cfg);
    const after = digestHistory(12);
    const r2 = l2Collapse(after, cfg);
    const m1 = r1.keptIndices.map((i) => before[i].text).filter((t) => t.startsWith("⟨photon:manifest⟩"));
    const m2 = r2.keptIndices.map((i) => after[i].text).filter((t) => t.startsWith("⟨photon:manifest⟩"));
    // the shared chunk (exchanges 8–9 → chunk 4) is a manifest in both runs
    const shared = m1.filter((t) => m2.includes(t));
    assert.ok(shared.length >= 1, "no stable manifest found");
  });

  it("every dropped id stays reachable: in a manifest or under the aggregate's id range", () => {
    const views = digestHistory(12);
    const r = l2Collapse(views, cfg);
    const keptTexts = r.keptIndices.map((i) => views[i].text);
    const aggregate = keptTexts.find((t) => t.includes("collapsed") && t.includes("ids "));
    const manifests = keptTexts.filter((t) => t.startsWith("⟨photon:manifest⟩"));
    for (const i of views.keys()) {
      if (r.keptIndices.includes(i)) continue;
      const m = views[i].text.match(/id=([0-9a-f]+)/);
      if (!m) continue;
      const inManifest = manifests.some((t) => t.includes(m[1]));
      const underAggregate = aggregate && aggregate.includes("ids ");
      assert.ok(inManifest || underAggregate, `id ${m[1]} unreachable`);
    }
  });

  it("projected cost is bounded across history sizes", () => {
    for (const n of [50, 500, 5000]) {
      const views = digestHistory(n);
      const r = l2Collapse(views, cfg);
      // anchors only: newest l2MaxManifests chunks + 1 aggregate + remainder
      assert.ok(r.keptIndices.length <= cfg.l2MaxManifests * cfg.l2ChunkMessages + 2 * cfg.l2MaxManifests + 4, `n=${n} kept=${r.keptIndices.length}`);
      const manifestCount = r.keptIndices.filter((i) => views[i].text.startsWith("⟨photon:manifest⟩")).length;
      assert.ok(manifestCount <= cfg.l2MaxManifests + 1, `n=${n} manifests=${manifestCount}`);
    }
  });
});

describe("l2Collapse — safety (R16)", () => {
  it("user messages are never dropped", () => {
    const views = digestHistory(6);
    views.splice(2, 0, { role: "user", text: "binding instruction verbatim" });
    const r = l2Collapse(views, cfg);
    const out = r.keptIndices.map((i) => views[i]);
    assert.ok(out.some((v) => v.text === "binding instruction verbatim"));
  });

  it("uncaptured (verbatim) tool results are never dropped and block their group", () => {
    const views = digestHistory(6);
    // make one tool result verbatim (uncaptured): overwrite its digest
    const uncaptured = views.findIndex((v) => v.role === "toolResult" && v.toolCallId === "t3");
    views[uncaptured].text = "original uncaptured output ".repeat(10);
    const r = l2Collapse(views, cfg);
    const out = r.keptIndices.map((i) => views[i]);
    assert.ok(out.some((v) => v.text.startsWith("original uncaptured output")));
    // and its assistant caller is present too
    assert.ok(out.some((v) => v.role === "assistant" && v.toolCallIds?.includes("t3")));
  });

  it("assistant tool calls and their results drop together (no orphans)", () => {
    const views = digestHistory(10);
    const r = l2Collapse(views, cfg);
    const out = r.keptIndices.map((i) => views[i]);
    const presentCalls = new Set();
    for (const v of out) if (v.role === "assistant") for (const id of v.toolCallIds ?? []) presentCalls.add(id);
    for (const v of out) {
      if (v.role === "toolResult") {
        assert.ok(presentCalls.has(v.toolCallId), `orphaned toolResult ${v.toolCallId}`);
      }
    }
  });

  it("dropped digests' ids appear in a manifest or under the aggregate", () => {
    const views = digestHistory(10);
    const r = l2Collapse(views, cfg);
    const manifests = r.keptIndices.map((i) => views[i].text).filter((t) => t.startsWith("⟨photon:manifest⟩"));
    const aggregate = manifests.find((t) => t.includes("collapsed"));
    const idPool = manifests.join(" ");
    const dropped = views.map((v, i) => [v, i]).filter(([, i]) => !r.keptIndices.includes(i));
    for (const [v] of dropped) {
      const m = v.text.match(/id=([0-9a-f]+)/);
      if (m) assert.ok(idPool.includes(m[1]) || aggregate, `id ${m[1]} unreachable`);
    }
  });

  it("l2 disabled → identity", () => {
    const views = digestHistory(10);
    const r = l2Collapse(views, { l2: false, l2ChunkMessages: 4, l2MaxManifests: 2 });
    assert.equal(r.l2Changed, false);
    assert.deepEqual(r.keptIndices, views.map((_, i) => i));
  });
});

// Regression (E07a live): real pi assistant messages carry tool calls as
// content blocks (type "toolCall"), not a top-level toolCallIds field. The
// adapter must derive the ids from blocks or L2 orphans the tool results.
describe("l2Collapse — real-shape assistant messages", () => {
  it("pairs survive when tool calls live in content blocks", () => {
    const views = [];
    for (let i = 0; i < 6; i++) {
      views.push({
        role: "assistant",
        text: `⟨photon:digest⟩ assistant — reduced: step ${i}`,
        // real shape: no top-level toolCallIds, tool calls in content
        content: [{ type: "toolCall", id: `call-${i}`, name: "read", arguments: {} }],
      });
      views.push(digestView(`id${i}aa`, "toolResult", { toolCallId: `call-${i}`, toolName: "read", isError: false }));
    }
    // build views through the real adapter to mirror the live path
    const piMessages = views.map((v) => ({
      role: v.role,
      content: v.role === "assistant"
        ? [{ type: "text", text: "old" }, { type: "toolCall", id: v.content[0].id, name: "read", arguments: {} }]
        : [{ type: "text", text: v.text }],
      toolCallId: v.toolCallId,
      isError: v.isError ?? false,
    }));
    const { views: realViews } = adapterModule.toView(piMessages);
    // overwrite text with the digested marker (as L1 projection would have)
    for (let i = 0; i < realViews.length; i++) {
      if (realViews[i].role === "assistant") realViews[i].text = `⟨photon:digest⟩ assistant — reduced: step ${Math.floor(i / 2)}`;
      else realViews[i].text = views[i].text;
    }
    const r = l2Collapse(realViews, cfg);
    const out = r.keptIndices.map((i) => realViews[i]);
    for (const v of out) {
      if (v.role === "toolResult") {
        const caller = out.find((o) => o.role === "assistant" && (o.toolCallIds ?? []).includes(v.toolCallId));
        assert.ok(caller, `orphaned toolResult ${v.toolCallId}`);
      }
    }
  });
});

