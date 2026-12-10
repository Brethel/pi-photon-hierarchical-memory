// E06: cache-aware promotion trade-off comparison. Local replay simulation —
// NO provider calls. Replays a growing synthetic session step by step, builds
// the projected context per step with promotionHysteresis off vs on, and
// computes a normalized request-cost model:
//   cost(step) = changedSuffixTokens * 1.0 + cachedPrefixTokens * CACHE_RATIO
// where changed-suffix = projected tokens from the first changed message to
// the end (a provider cache invalidates from the first difference), and
// CACHE_RATIO models cached-read pricing (default 0.1; providers vary —
// rerun with your provider's ratio via PROMO_CACHE_RATIO env).
// Labels: this is a model, not a billing truth (plan §8 gates still require
// real provider metrics for a release claim).
import { toView } from "../../src/adapter.js";
import { projectMessages } from "../../src/project.js";
import { l2Collapse } from "../../src/l2.js";
import { estimateTokens } from "../../src/estimator.js";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { createStore } from "../../src/store.js";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const CACHE_RATIO = Number(process.env.PROMO_CACHE_RATIO ?? 0.1);
const TURNS = Number(process.env.PROMO_TURNS ?? 60);

function buildHistory(n) {
  // turn = user request + assistant reply + bash tool result (~600 est tokens)
  const msgs = [];
  for (let i = 0; i < n; i++) {
    msgs.push({ role: "user", content: [{ type: "text", text: `Fix failing test ${i} and report the exact error.` }] });
    msgs.push({ role: "assistant", content: [{ type: "text", text: `Checking test ${i}, reading the failing output now.` }] });
    const line = `test run ${i}: assert ok — output chunk ${"abcdefgh".repeat(4)}`;
    const body = Array.from({ length: 12 }, (_, k) => `${line} ${k}`).join("\n"); // ~600 chars
    msgs.push({ role: "toolResult", toolCallId: `t${i}`, toolName: "bash", isError: false, content: [{ type: "text", text: body }] });
  }
  return msgs;
}

const dir = mkdtempSync(join(tmpdir(), "photon-e06-"));
const store = createStore({ filePath: join(dir, "s.jsonl") });

// capture all tool results first (the store is the archive)
const FULL = buildHistory(TURNS);
for (let i = 0; i < FULL.length; i++) {
  const m = FULL[i];
  if (m.role === "toolResult") {
    store.append({ toolCallId: m.toolCallId, tool: m.toolName, input: { command: "npm test" }, content: m.content[0].text });
  }
}

function projectStep(n, config) {
  // context for a session of n turns = first 3n messages (all turns so far)
  const msgs = FULL.slice(0, n * 3);
  const { views } = toView(msgs);
  const { messages: projected } = projectMessages(views, {
    estimator: estimateTokens,
    config,
    lookup: (id) => store.findByToolCallId(id),
  });
  const l2 = config.l2 ? l2Collapse(projected, config) : { keptIndices: projected.map((_, i) => i) };
  return l2.keptIndices.map((i) => projected[i]);
}

function simulate(config) {
  const rows = [];
  let prev = [];
  for (let n = 2; n <= TURNS; n++) {
    const proj = projectStep(n, config);
    let firstChanged = 0;
    while (
      firstChanged < Math.min(prev.length, proj.length) &&
      firstChanged < proj.length &&
      prev[firstChanged]?.text === proj[firstChanged]?.text
    ) {
      firstChanged++;
    }
    if (prev.length === proj.length && firstChanged === proj.length && n > 2) {
      // identical context (should not happen in a growing session)
      rows.push({ n, changedSuffix: 0, cached: 0, cost: 0, projectedTokens: 0 });
      continue;
    }
    const suffixTokens = proj.slice(firstChanged).reduce((s, m) => s + estimateTokens(m.text), 0);
    const cachedTokens = proj.slice(0, firstChanged).reduce((s, m) => s + estimateTokens(m.text), 0);
    rows.push({
      n,
      changedSuffix: suffixTokens,
      cached: cachedTokens,
      cost: suffixTokens + cachedTokens * CACHE_RATIO,
      projectedTokens: proj.reduce((s, m) => s + estimateTokens(m.text), 0),
    });
    prev = proj;
  }
  return rows;
}

const immediate = simulate({ ...DEFAULT_CONFIG, promotionHysteresis: false });
const hysteresis = simulate({ ...DEFAULT_CONFIG, promotionHysteresis: true, promotionHoldMessages: 4 });

const avg = (rows, key) => rows.reduce((s, r) => s + r[key], 0) / rows.length;
const p = (rows, key, q) => [...rows].map((r) => r[key]).sort((a, b) => a - b)[Math.floor(q * (rows.length - 1))];

console.log(`E06 promotion trade-off (replay simulation, CACHE_RATIO=${CACHE_RATIO}, ${TURNS} turns)`);
console.log(`  immediate : avg cost/req=${avg(immediate, "cost").toFixed(0)} (suffix=${avg(immediate, "changedSuffix").toFixed(0)}, cached=${avg(immediate, "cached").toFixed(0)})  projectedTokens avg=${avg(immediate, "projectedTokens").toFixed(0)} p95=${p(immediate, "projectedTokens", 0.95).toFixed(0)}`);
console.log(`  hysteresis: avg cost/req=${avg(hysteresis, "cost").toFixed(0)} (suffix=${avg(hysteresis, "changedSuffix").toFixed(0)}, cached=${avg(hysteresis, "cached").toFixed(0)})  projectedTokens avg=${avg(hysteresis, "projectedTokens").toFixed(0)} p95=${p(hysteresis, "projectedTokens", 0.95).toFixed(0)}`);
const better = avg(immediate, "cost") < avg(hysteresis, "cost") ? "immediate" : "hysteresis";
console.log(`  verdict: ${better} is cheaper under this model; enable only if the gap is decisive for your provider's pricing`);

rmSync(dir, { recursive: true, force: true });
