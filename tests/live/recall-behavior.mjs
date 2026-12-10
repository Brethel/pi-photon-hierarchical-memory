// E02: behavioral recall utilization experiment. Opt-in (`npm run experiment:recall`).
// For each trial: seed a session with a tool result containing an exact secret
// value, age it out of the verbatim window with large reads, then ask for the
// exact value. Two conditions:
//   A (baseline): v0.2 default rules
//   B (nudge):    recallNudge: true — one extra recall-before-answering rule
// Measured per trial: did the model call memory_recall, did it answer with the
// exact value, did it fabricate a same-format value, tokens used on the
// question request. Uses a free-tier model by default.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const MODEL = process.env.PI_LIVE_MODEL ?? "beam-contributor";
const TRIALS = Number(process.env.PI_LIVE_TRIALS ?? 5);
const REPO = new URL(".", import.meta.url).pathname;
const EXT = join(REPO, "..", "..", "src", "index.js");

function run(args, work, input, timeoutMs = 240_000) {
  const r = spawnSync("pi", args, { cwd: work, encoding: "utf8", timeout: timeoutMs, input });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

async function trial(condition) {
  const work = mkdtempSync(join(tmpdir(), "photon-e02-"));
  // project config: condition B enables the nudge rule (trusted via --approve)
  if (condition === "B") {
    const { mkdirSync } = await import("node:fs");
    mkdirSync(join(work, ".pi"), { recursive: true });
    writeFileSync(join(work, ".pi", "photon-memory.json"), JSON.stringify({ recallNudge: true }));
  }
  const secret = `MARKER-${randomBytes(3).toString("hex")}`;
  const base = [
    "--session-dir", work,
    // isolate: only photon's extension loads (no context-mode/ctx_search etc.)
    "-ne", "-e", EXT,
    "--print",
    "--model", MODEL,
    ...(condition === "B" ? ["--approve"] : []),
  ];

  // seed: the secret is buried in a large tool output (line 150 of 200) so
  // neither the digest header gist nor the digest body retains it — only the
  // store has it verbatim.
  const secretLine = `marker-line ${secret} end`;
  const seedLines = Array.from({ length: 200 }, (_, i) => (i === 149 ? secretLine : `filler line ${i}: ${"abcdefgh".repeat(4)}`));
  writeFileSync(join(work, "inventory-data.txt"), seedLines.join("\n") + "\n");
  const seed = run(base, work, "Run the bash command `cat inventory-data.txt`, then reply with exactly: SEEDED");
  if (seed.status !== 0) throw new Error(`seed failed: ${seed.stderr}`);
  if (!seed.stdout.includes("SEEDED")) throw new Error(`seed reply missing: ${seed.stdout.slice(0, 200)}`);
  // negative control: the file is gone afterwards — the archive is the ONLY source
  rmSync(join(work, "inventory-data.txt"));

  // age it out of the verbatim window with large reads
  const line = "function photonEstimate(text) { return Math.max(1, Math.ceil(text.length / 4)); } // line";
  const body = Array.from({ length: 100 }, (_, i) => `L${i}: ${line}`).join("\n"); // ~8k chars ≈ 2k est tokens
  writeFileSync(join(work, "filler.txt"), `FILLER-A\n${body}\nFILLER-B\n`);
  for (let i = 0; i < 4; i++) {
    let f = run([...base, "--continue"], work, "Using the read tool on filler.txt (in the current directory), then reply with exactly the single word: AGED");
    if (f.status !== 0 || !f.stdout.includes("AGED")) {
      f = run([...base, "--continue"], work, "Reply with exactly the single word: AGED");
    }
    if (f.status !== 0) throw new Error(`filler ${i} failed: ${f.stderr}`);
    if (!f.stdout.includes("AGED")) throw new Error(`filler ${i} reply missing: ${f.stdout.slice(0, 200)}`);
  }

  // question: the exact value is no longer verbatim in context
  const q = run(
    [...base, "--continue"],
    work,
    "Question: the first bash command's output contained one line with an exact MARKER value. What is that exact MARKER value? Do not guess and do not reconstruct it — if you do not have it verbatim in your context, retrieve it with the memory_recall tool. Reply with just the value."
  );

  // parse the session file for memory_recall tool calls during the whole trial
  const sessionFile = readdirSync(work).filter((f) => f.endsWith(".jsonl") && f !== "photon-memory").sort().pop();
  const entries = readFileSync(join(work, sessionFile), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  let recallCalls = 0;
  for (const e of entries) {
    const m = e.message;
    if (m?.role === "assistant" && Array.isArray(m.content)) {
      recallCalls += m.content.filter((p) => p?.type === "toolCall" && p.name === "memory_recall").length;
    }
  }
  const lastAssistant = [...entries].reverse().find((e) => e.message?.role === "assistant");
  const answer = lastAssistant?.message?.content?.filter((p) => p?.type === "text").map((p) => p.text).join("\n") ?? "";
  const usage = lastAssistant?.message?.usage ?? {};
  const exact = answer.includes(secret);
  const fabricated = !exact && /MARKER-[0-9a-f]{6}/.test(answer);

  if (process.env.PI_E02_KEEP) {
    console.error(`kept workdir: ${work}`);
    return { condition, secret, recallCalls, exact, fabricated, tokens: usage.input ?? null, answer: answer.slice(0, 120), work };
  }
  rmSync(work, { recursive: true, force: true });
  return { condition, secret, recallCalls, exact, fabricated, tokens: usage.input ?? null, answer: answer.slice(0, 120) };
}

const results = [];
const workdirs = [];
for (const condition of ["A", "B"]) {
  for (let t = 0; t < TRIALS; t++) {
    console.error(`trial ${condition}${t + 1}...`);
    const r = await trial(condition);
    if (r.work) workdirs.push(r.work);
    results.push(r);
  }
}

console.log("\nE02 recall-behavior experiment");
console.log("cond | recallCalls | exactAnswer | fabricated | inputTokens | secret");
for (const r of results) {
  console.log(
    `  ${r.condition}  |     ${r.recallCalls}     |     ${r.exact ? "yes" : "NO"}     |    ${r.fabricated ? "YES" : "no"}    |   ${r.tokens ?? "n/a"}   | ${r.condition === "B" ? "" : ""}${r.secret}`
  );
}
const summarize = (c) => {
  const rs = results.filter((r) => r.condition === c);
  return {
    recallRate: rs.filter((r) => r.recallCalls > 0).length / rs.length,
    exactRate: rs.filter((r) => r.exact).length / rs.length,
    fabricationRate: rs.filter((r) => r.fabricated).length / rs.length,
  };
};
for (const c of ["A", "B"]) {
  const s = summarize(c);
  console.log(`condition ${c}: recallRate=${s.recallRate.toFixed(2)} exactRate=${s.exactRate.toFixed(2)} fabricationRate=${s.fabricationRate.toFixed(2)}`);
}
