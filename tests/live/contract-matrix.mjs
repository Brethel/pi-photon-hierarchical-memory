// E07: contract matrix across adapters. Opt-in (`npm run matrix:live`).
// Runs the full E07a contract check on every adapter in the free tier by
// default; extend via PI_LIVE_MATRIX="provider/model,provider/model".
// Paid adapters are opt-in only — never run implicitly (plan cost controls).
import { runContract } from "./live-contract.mjs";

const DEFAULT_MATRIX = [
  "opencode-go/beam-contributor",
  "opencode-go/iceman-contributor-free",
  "opencode-go/muse-ember-1.1-free",
  "opencode-go/subq-savant-1.4-free",
  "zai/glm-5.2-highspeed",
  "zai/glm-5.3-highspeed",
];

const list = process.env.PI_LIVE_MATRIX
  ? process.env.PI_LIVE_MATRIX.split(",").map((s) => s.trim()).filter(Boolean)
  : DEFAULT_MATRIX;

const results = [];
for (const adapter of list) {
  const [provider, model] = adapter.includes("/") ? adapter.split("/", 2) : [undefined, adapter];
  process.stderr.write(`contract: ${adapter} ... `);
  try {
    const summary = await runContract({ model, provider: model ? provider : undefined });
    console.error(`OK (${summary.entries} store entries)`);
    results.push({ adapter, ok: true });
  } catch (err) {
    const msg = String(err.message).split("\n")[0];
    // 4xx from the provider before any photon code ran (subscription/quota)
    // means the adapter is not accessible with current credentials — that is
    // not a photon contract failure; classify honestly.
    const inaccessible = /429|subscription|quota|unauthor|401|403/i.test(msg);
    console.error(`${inaccessible ? "INACCESSIBLE" : "FAIL"}: ${msg.slice(0, 140)}`);
    results.push({ adapter, ok: false, inaccessible, error: msg.slice(0, 140) });
  }
}

console.log("\nE07 contract matrix");
for (const r of results) {
  const mark = r.ok ? "✔ pass" : r.inaccessible ? "✖ inaccessible (credentials)" : "✖ CONTRACT FAIL";
  console.log(`  ${mark}  ${r.adapter}${r.ok ? "" : ` — ${r.error}`}`);
}
const okCount = results.filter((r) => r.ok).length;
const inacc = results.filter((r) => r.inaccessible).length;
console.log(`${okCount}/${results.length} adapters pass the live contract${inacc ? `, ${inacc} inaccessible with current credentials` : ""}`);
// exit 1 only on real contract failures, not credential-level inaccessibility
if (results.some((r) => !r.ok && !r.inaccessible)) process.exitCode = 1;
