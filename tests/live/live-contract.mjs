// E07a: real-pi contract check. Verifies, against a real pi + model adapter:
//   1. capture fires on real tool_result events and writes the store
//   2. projection survives real provider serialization (F03)
//   3. memory_recall works through the real harness (R5)
//   4. no recursive capture of photon's own recall results (R10)
// Opt-in (`npm run test:live` — default free model; PI_LIVE_MODEL /
// PI_LIVE_PROVIDER override). Matrix runner: tests/live/contract-matrix.mjs.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const REPO = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const EXT = join(REPO, "src", "index.js");

export async function runContract({
  model = process.env.PI_LIVE_MODEL ?? "beam-contributor",
  provider = process.env.PI_LIVE_PROVIDER,
  work = mkdtempSync(join(tmpdir(), "photon-live-")),
  keep = false,
} = {}) {
  function run(args, input) {
    const r = spawnSync("pi", args, {
      cwd: work,
      encoding: "utf8",
      timeout: 240_000,
      input,
      env: { ...process.env },
    });
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  }

  const args = ["--session-dir", work, "-e", EXT, "--print", "--model", model];
  if (provider) args.push("--provider", provider);

  // --- 1. capture + projection through a real tool loop -----------------------
  writeFileSync(join(work, "sample.txt"), "PHOTON-LIVE-CONTRACT-42\nsecond line\n");
  const prompt1 =
    "Do exactly two things using tools: " +
    "1) run the bash command `echo photon-live-$((30*7))`; " +
    "2) read the file sample.txt in the current directory. " +
    "Then output both exact results on separate lines.";
  const r1 = run(args, prompt1);
  assert.equal(r1.status, 0, `pi run 1 failed: ${r1.stderr}`);
  assert.ok(r1.stdout.includes("photon-live-210"), `model output missing bash result:\n${r1.stdout}`);
  assert.ok(r1.stdout.includes("PHOTON-LIVE-CONTRACT-42"), `model output missing file content:\n${r1.stdout}`);

  // store: session dir → photon-memory/<rootSessionId>.jsonl
  const pmDir = join(work, "photon-memory");
  assert.ok(existsSync(pmDir), "photon-memory store dir created under session dir");
  const storeFiles = readdirSync(pmDir).filter((f) => f.endsWith(".jsonl"));
  assert.equal(storeFiles.length, 1, "one store file for the session");
  const entries = readFileSync(join(pmDir, storeFiles[0]), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
  assert.ok(entries.length >= 2, `expected ≥2 captured entries, got ${entries.length}`);
  const bashEntry = entries.find((e) => e.tool === "bash");
  assert.ok(bashEntry, "bash tool result captured");
  assert.ok(bashEntry.content.includes("photon-live-210"), "bash output captured verbatim");
  const readEntry = entries.find((e) => e.tool === "read");
  assert.ok(readEntry, "read tool result captured");
  assert.ok(readEntry.content.includes("PHOTON-LIVE-CONTRACT-42"), "file content captured verbatim");
  for (const e of entries) {
    assert.match(e.id, /^[0-9a-f]{6}$/, "entry id format");
    assert.equal(typeof e.ts, "number", "entry timestamp");
    assert.ok(e.leafId, "branch tip recorded (R14)");
  }

  // --- 2. recall through the real harness (R5) + no recursive capture (R10) ---
  const before = entries.length;
  let r2 = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    r2 = run(
      [...args, "--continue"],
      'Call the memory_recall tool EXACTLY once, passing the parameter {"query":"photon-live"} (a JSON object with a "query" key — not empty). Then report the exact stored text it returned.'
    );
    assert.equal(r2.status, 0, `pi run 2 (attempt ${attempt}) failed: ${r2.stderr}`);
    if (r2.stdout.includes("photon-live-210")) break;
  }
  assert.ok(r2.stdout.includes("photon-live-210"), `recall output missing stored content:\n${r2.stdout}`);
  const entries2 = readFileSync(join(pmDir, storeFiles[0]), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
  const grew = entries2.length - before;
  assert.ok(grew <= 0, `R10: store must not grow from recall results (grew by ${grew})`);

  if (!keep) rmSync(work, { recursive: true, force: true });
  return { model, entries: entries2.length };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  const summary = await runContract();
  console.log(`live contract: OK (model=${summary.model}, store=${summary.entries} entries)`);
}
