// E04: calibrate the chars/4 token estimator against real provider usage.
// Opt-in (`npm run calibrate:live`). Runs a multi-turn live session where each
// turn adds a tool result of known content, then compares, per request, the
// estimator's view of "what was added since the last request" with the
// provider-reported prompt-token delta (input + cacheRead + cacheWrite).
//
// Output: per-step table + summary (mean/median/p95 of est/actual ratio),
// plus the constant system/schema overhead estimated from the first request.
// Not part of `npm test`; requires pi on PATH and network access.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { estimateTokens } from "../../src/estimator.js";

const REPO = new URL(".", import.meta.url).pathname;
const EXT = join(REPO, "..", "..", "src", "index.js");
const MODEL = process.env.PI_LIVE_MODEL ?? "beam-contributor";
const SIZES = [1000, 5000, 20000, 40000];
const WORK = mkdtempSync(join(tmpdir(), "photon-cal-"));

function run(args, input) {
  const r = spawnSync("pi", args, { cwd: WORK, encoding: "utf8", timeout: 300_000, input });
  if (r.status !== 0) throw new Error(`pi failed (status ${r.status}, signal ${r.signal}): ${r.stderr?.slice(0, 400)} | stdout: ${r.stdout?.slice(0, 200)}`);
  return r.stdout;
}

const baseArgs = ["--session-dir", WORK, "-e", EXT, "--print", "--model", MODEL];

// turn 1 primes the session; each later turn adds one tool result of known size
console.error("turn: prime");
run(baseArgs, "Reply with exactly: READY");
for (const size of SIZES) {
  const line = "function photonEstimate(text) { return Math.max(1, Math.ceil(text.length / 4)); } // line";
  const body = Array.from({ length: Math.ceil(size / line.length) }, (_, i) => `L${i}: ${line}`).join("\n");
  writeFileSync(join(WORK, "big.txt"), `LINE-A\n${body}\nLINE-B\n`);
  console.error(`turn: read ${size}`);
  run([...baseArgs, "--continue"], `Read the file big.txt in the current directory, then reply with exactly: DONE${size}`);
}

// parse the newest session file in the session dir
const sessionFile = readdirSync(WORK)
  .filter((f) => f.endsWith(".jsonl") && f !== "photon-memory")
  .sort()
  .pop();
const entries = readFileSync(join(WORK, sessionFile), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

// assistant messages carry usage; the messages between two consecutive
// assistant responses are what the estimator should account for
const promptIdx = [];
entries.forEach((e, i) => {
  if (e.message?.role === "assistant" && e.message.usage) promptIdx.push(i);
});
if (promptIdx.length < 3) throw new Error("not enough usage-bearing assistant messages parsed");

const promptTokens = (u) => (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);

// system + tool-schema overhead: first request's prompt tokens minus the
// estimate of the single user message that started the session
const firstUser = entries.slice(0, promptIdx[0]).filter((e) => e.message?.role === "user");
const overhead = promptTokens(entries[promptIdx[0]].message.usage) - firstUser.reduce((n, e) => n + estimateTokens(messageText(e.message)), 0);

const rows = [];
for (let k = 1; k < promptIdx.length; k++) {
  const between = entries.slice(promptIdx[k - 1] + 1, promptIdx[k] + 1);
  const est = between.reduce((n, e) => n + (e.message ? estimateTokens(messageText(e.message)) : 0), 0);
  const actual = promptTokens(entries[promptIdx[k]].message.usage) - promptTokens(entries[promptIdx[k - 1]].message.usage);
  if (actual <= 0) continue;
  rows.push({ size: between.reduce((n, e) => n + (e.message ? messageText(e.message) : "").length, 0), est, actual, ratio: est / actual });
}
const plausible = rows.filter((r) => r.actual >= r.est * 0.2 && r.est >= 200); // est<200: per-message overhead noise
const anomalous = rows.length - plausible.length;

function messageText(m) {
  return typeof m.content === "string" ? m.content : (m.content ?? []).filter((p) => p?.type === "text").map((p) => p.text).join("\n");
}

const ratios = (plausible.length >= 3 ? plausible : rows).map((r) => r.ratio).sort((a, b) => a - b);
const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
const p = (q) => ratios[Math.min(ratios.length - 1, Math.floor(q * ratios.length))];

console.log("E04 estimator calibration (chars/4 vs provider prompt-token deltas)");
console.log(`model=${MODEL}  system+schema overhead ≈ ${overhead} tokens`);
for (const r of rows) {
  console.log(`  added chars=${String(r.size).padStart(6)}  est=${String(r.est).padStart(6)}  actual=${String(r.actual).padStart(6)}  ratio=${r.ratio.toFixed(3)}`);
}
console.log(`  mean ratio=${mean.toFixed(3)}  p50=${p(0.5).toFixed(3)}  p95=${p(0.95).toFixed(3)}`);
if (plausible.length >= 3 && anomalous > 0) console.log(`  ${anomalous} implausible deltas excluded (provider cache accounting)`);
console.log(`  verdict: chars/4 ${mean < 0.85 ? "UNDER" : mean > 1.15 ? "OVER" : "WITHIN"}-estimates (0.85–1.15 band)`);

rmSync(WORK, { recursive: true, force: true });
