// E07 tier 1 (fixed transcript replay — isolates projection, no model calls):
// identical synthetic transcript replayed through each configuration:
//   native pi      — no projection (baseline context size)
//   L1 only        — v0.1-style per-message digests (l2 off)
//   v0.2 defaults  — L1 + L2 manifests + hysteresis off
//   v0.2 + hysteresis — promotionHysteresis on
// Reports projected tokens, ratio vs native, and protected-content weight.
// Deterministic; safe to run anywhere. Real cost/latency claims still require
// the paid-provider tier (plan §8).
import { toView } from "../../src/adapter.js";
import { projectMessages } from "../../src/project.js";
import { l2Collapse } from "../../src/l2.js";
import { estimateTokens } from "../../src/estimator.js";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { createStore } from "../../src/store.js";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const TURNS = Number(process.env.BENCH_TURNS ?? 300);

function buildHistory(n) {
  const msgs = [];
  for (let i = 0; i < n; i++) {
    msgs.push({ role: "user", content: [{ type: "text", text: `Fix failing test ${i} and report the exact error. Do not touch src/legacy.` }] });
    msgs.push({ role: "assistant", content: [{ type: "text", text: `Checking test ${i}, reading the failing output now.` }] });
    const line = `test run ${i}: assert ok — output chunk ${"abcdefgh".repeat(4)}`;
    const body = Array.from({ length: 12 }, (_, k) => `${line} ${k}`).join("\n");
    msgs.push({ role: "toolResult", toolCallId: `t${i}`, toolName: "bash", isError: false, content: [{ type: "text", text: body }] });
  }
  return msgs;
}

const dir = mkdtempSync(join(tmpdir(), "photon-e07-"));
const store = createStore({ filePath: join(dir, "s.jsonl") });
const FULL = buildHistory(TURNS);
for (const m of FULL) {
  if (m.role === "toolResult") {
    store.append({ toolCallId: m.toolCallId, tool: m.toolName, input: { command: "npm test" }, content: m.content[0].text });
  }
}

function projected(msgs, config) {
  const { views } = toView(msgs);
  const { messages: proj, stats } = projectMessages(views, {
    estimator: estimateTokens,
    config,
    lookup: (id) => store.findByToolCallId(id),
  });
  const l2 = config.l2 ? l2Collapse(proj, config) : { keptIndices: proj.map((_, i) => i) };
  const kept = l2.keptIndices.map((i) => proj[i]);
  const tokens = kept.reduce((s, m) => s + estimateTokens(m.text), 0);
  return { tokens, messages: kept.length, stats };
}

const native = FULL.reduce((s, m) => s + estimateTokens((m.content ?? []).filter((p) => p?.type === "text").map((p) => p.text).join("\n")), 0);
const configs = [
  ["native (no projection)", null],
  ["L1 only (v0.1 style)", { ...DEFAULT_CONFIG, l2: false }],
  ["v0.2 defaults", DEFAULT_CONFIG],
  ["v0.2 + hysteresis", { ...DEFAULT_CONFIG, promotionHysteresis: true }],
];

console.log(`E07 transcript replay — identical ${TURNS}-turn history (${native.toLocaleString()} native est. tokens, store=${store.count()} entries)`);
for (const [name, config] of configs) {
  if (!config) {
    console.log(`  ${name.padEnd(22)} ${native.toLocaleString().padStart(9)} tokens  ratio 1.000  messages ${FULL.length}`);
    continue;
  }
  const r = projected(FULL, config);
  console.log(
    `  ${name.padEnd(22)} ${r.tokens.toLocaleString().padStart(9)} tokens  ratio ${(r.tokens / native).toFixed(3)}  messages ${r.messages}  protected=${r.stats.protectedTokens}`
  );
}

rmSync(dir, { recursive: true, force: true });
