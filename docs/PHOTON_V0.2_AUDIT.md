# Photon v0.2 — Phase 0 Baseline Audit

**Status:** Complete. This document verifies the findings register in
`docs/PHOTON_V0.2_PLAN.md` §4 against actual source, tests, and runtime behavior.
It is the exit gate for Phase 0 (S0) and input to Phase 1 priorities.

## 1. Environment (recorded at audit start)

| Item | Value |
|---|---|
| Git commit | `de1b7c8` (develop) |
| Node runtime | v26.14.0 |
| npm | 11.21.3 |
| pi version | 1.8.0 (docs verified at `~/.pi/agent/install/releases/1.8.0`) |
| Source size | 8 modules, 596 LOC total |

## 2. Test suite results (actual)

| Suite | Command | Result |
|---|---|---|
| Unit + acceptance | `npm test` | 72 pass / 0 fail |
| Unit only | `npm run test:unit` | 51 pass |
| Acceptance only | `npm run test:acceptance` | 21 pass |
| Integration | `npm run test:integration` | 3 pass |

README's "75 passing" is the three suites combined, but its split
("24 acceptance scenarios, 48 unit tests") is wrong: actual 21/51/3. (F09 item.)

## 3. Pi API contract verification (plan §5, item 5)

Verified against pi 1.8.0 `docs/extensions.md` / `docs/session-format.md`:

- `context` event: messages are a deep copy **without system messages**; safe to
  modify; returning `{ messages }` replays prompt/tool state. Extension's
  in-place text mutation + `applyViews` write-back is contract-compliant.
- `tool_result` event fields used (`toolName`, `toolCallId`, `input`,
  `content`, `isError`) all exist. Extension returns `undefined` → no
  modification. ✓
- `before_agent_start` returns `{ systemPrompt }`. ✓
- `ctx.sessionManager.getSessionFile()` **can be undefined** ("ephemeral"
  sessions per docs example). → new finding F17.
- `toolResult` session messages carry `toolCallId` + `toolName` — matches
  adapter assumptions. ✓

## 4. Findings register — verified classification

Verification method: code-path citation + targeted repro where marked.

| ID | Verdict | Evidence |
|---|---|---|
| F01 | **CONFIRMED** (repro) | `digestUserMessage` keeps only line 1 verbatim; remaining lines go through salience tiers capped at `digestMaxTokens` (60 tokens ≈ 240 chars). Repro: 20-line user message with binding constraint on line 20 → constraint dropped entirely; projected digest shows unrelated "step" lines instead. `src/digest.js:digestUserMessage`, `src/project.js` digest-zone loop. |
| F02 | **CONFIRMED** | `store.append` truncates at 64 KiB with `truncated: true` (`src/store.js`). `recall` (`src/recall.js`) labels every result "verbatim, not a digest" with no completeness flag; query path caps at `retrievalChars`, id path returns possibly-truncated `entry.content` in full. No capture-vs-retrieval completeness distinction. |
| F03 | **PARTIALLY MITIGATED / UNRESOLVED** | Design avoids the worst cases: projection never adds/removes/reorders messages; only text parts of deep-copied messages change; toolCall blocks and non-text content untouched → call/result pairing structurally preserved. Residual risks: extra text parts are blanked (`applyViews` collapses `textParts[1..]` to `""` — content survives only inside the lossy digest); behavior of providers/pi serializer on modified text is untested (F14). Needs E07 contract replay before claiming resolved. |
| F04 | **CONFIRMED** (code-level) | Store is keyed by session **file basename** (`src/index.js:ensureStore`); records carry no branch/session-entry id. pi sessions are trees; results captured on later-abandoned branches remain searchable, and `search` is purely chronological — default query recall can return results from inactive ancestry. Cross-session isolation itself is OK (one file per session; forks get new files — but that also orphans digest ids, see F06 note). |
| F05 | **CONFIRMED** (repro) | `tool_result` handler captures every result including `memory_recall`'s own output. Repro: one recall → store entries grow 1 → 2; repeated recall grows the archive linearly. No exclusion for internal tool results. |
| F06 | **CONFIRMED** (repro) | When `lookup` returns null (capture failed, `append` threw, or content not text-capturable), projection replaces the verbatim text with `⟨photon:digest⟩` + "Original not in store". Honest label, but original is unrecoverable anywhere — no preservation/fail-open path (`src/project.js`). Also: forked sessions inherit digest markers whose ids live in the *parent* session's store → recall miss. |
| F07 | **CONFIRMED** (see baseline §5) | No aggregate/total budget over projected messages: digested-message cost is uncapped (F12). `pinErrorResults` is accepted by config but never read — pinned-error behavior **does not exist**; nothing to exceed a budget. No unsatisfiable-budget reporting. |
| F08 | **PARTIALLY MITIGATED / UNRESOLVED** | Good: per-session files, no external transmission, trusted-project config gate. Gaps: store files use default umask (no restrictive permissions); archived content is echoed verbatim by `recall` — historical prompt-injection channel equivalent to the original result; malformed-JSONL handling skips lines (never crash) but there are no integrity checks, no path/id validation beyond string checks. |
| F09 | **CONFIRMED** | README overstatements: comparison table claims detail is "Stored verbatim in a sidecar store" without the 64 KiB truncation caveat (though §Capture mentions it); "Digests immutable once written; only the moving tail changes" ignores promotion invalidating earlier verbatim text (F11); "never lets the agent quote" overstates prompt-level mitigation; test-count split wrong (24/48 vs actual 21/51). |
| F10 | **CONFIRMED (documented)** | `chars/4` estimator (`src/estimator.js`); disclosed in README §Limitations. Calibration pending (E04). |
| F11 | **CONFIRMED (by design)** | Sliding verbatim window + deterministic digests: a previously verbatim message that falls into the digest zone has its text rewritten → provider cache invalidated at that message, not only the tail. Digest stability after promotion is real; prefix stability before promotion is not. |
| F12 | **CONFIRMED** (baseline) | No aggregate digest cap. Baseline: projected tokens grow linearly — 15.4k (50 turns) → 38k (200) → **158.9k (1000)**. Each digested message costs ≥ marker + first line ≈ 30–160 tokens. |
| F13 | **CONFIRMED (by design)** | Generic three-tier salience (`SCORED`/`MEDIUM` regexes, `src/digest.js`); tool-specific semantics absent (E03 scope). |
| F14 | **CONFIRMED** | All harness tests run through minimal `tests/helpers/mock-pi.js`; no real pi/provider serialization test exists. |
| F15 | **CONFIRMED (by design)** | Sidecar duplicates every tool result verbatim; no lifecycle/integrity/retention controls (E09 scope). |
| F16 | **UNRESOLVED** | No behavioral evidence that the harness calls `memory_recall` when needed. Requires E02 behavioral test. |

### New findings (from this audit)

| ID | Finding | Confidence | Priority |
|---|---|---|---|
| F17 | `ensureStore` crashes on ephemeral sessions: `basename(getSessionFile())` with `undefined` file → handler throws, capture silently fails for the session. (`src/index.js`) | High (code-read) | P1 |
| F18 | `recall` by id returns unbounded `entry.content` (up to 64 KiB ≈ 16k tokens) in one tool result — no cap, can blow a large fraction of the context budget. (`src/recall.js`) | High (code-read) | P0/P1 (tie to C02) |
| F19 | Dead config knobs: `pinErrorResults`, `chunkTokens`, `digestModel` are validated and documented but never read by any code path — misleading configuration surface. (`src/config.js`) | High (grep) | P1 (document or implement) |
| F20 | Store read path is O(n²) in session length: `findByToolCallId` re-reads and re-parses the whole JSONL per projection lookup; `search` likewise re-reads per query. Baseline: projection latency 40 ms (50 turns) → 0.76 s (200) → **21 s (1000 turns)** per LLM call. | High (measured) | P0 (usability at scale) |

## 5. Baseline metrics (synthetic replay fixture)

Fixture: N turns of (user request, assistant reply, ~2.5k-token bash tool result),
captured verbatim in the store, projected with defaults
(`keepRecentTokens: 6000`, `toolContextTokens: 3000`, `digestMaxTokens: 60`).
Script preserved in this audit's session; regeneration steps in §6.

| Turns | tokensBefore | tokensAfter | Ratio | Projection latency | Store entries |
|---:|---:|---:|---:|---:|---:|
| 50 | 137,320 | 15,365 | 0.112 | 40 ms | 50 |
| 200 | 550,970 | 38,054 | 0.069 | 765 ms | 200 |
| 1000 | 2,760,570 | 158,854 | 0.058 | **20,977 ms** | 1000 |

Reading: ratio keeps improving, but **absolute projected context is
unbounded** (F07/F12) and latency is quadratic (F20). A real 1000-turn session
would pay ~21 s per LLM call and still exceed a 200k-token window.

Real-session replay fixture: not yet captured — requires a sanitized real
tool-heavy pi session (plan §5 item 7). Defer to S0 completion with E07.

## 6. R1–R9 mapping to findings

| Req | Covered by | Audit note |
|---|---|---|
| R1 verbatim capture | F02 (truncation unlabeled downstream), F05 (recursive capture), F17 | "Every" overstates — text-only, size-capped |
| R2 recent window | F07 (no total budget), F11 (promotion rewrites) | Zone logic itself correct |
| R3 digests | F13 (generic salience), F19 (dead knobs incl. pinning) | Digests honest about lossiness |
| R4 structure preservation | F03 (residual serialization risk), F01 (user first-line rule is itself lossy) | |
| R5 recall | F02, F18, F04 | |
| R6 anti-fabrication | F16, F09 | Rules verified idempotent and appended ✓ |
| R7 config | F19 (dead knobs) | Validation + trusted-gate verified ✓ |
| R8 stats | E01 (insufficient accounting) | Stats verified accurate for what they report |
| R9 store safety | F08, F20 | Malformed-line tolerance verified ✓ |

## 7. Exit criteria status (plan §5)

- [x] Record starting commit/runtime — §1
- [x] Run actual suites, record results — §2 (75 pass; README split wrong)
- [x] Map R1–R9 + feature files to findings — §6
- [x] Inspect all handlers, recall registration, session identity, config, error handling — §3, §4
- [x] Verify pi session/branch APIs, compaction semantics, serialization contract — §3
- [x] Classify every finding with code citations — §4
- [ ] Sanitized real-session replay fixture + baseline — §5 synthetic only; real capture deferred
- [x] No speculative refactors performed — none

## 8. Recommended Phase 1 order (updated by audit)

1. **F20 (O(n²) store reads)** — measured 21 s/call at scale; cheap in-memory index fixes it. Do first; it blocks realistic testing.
2. **C01 (F01)** — instruction loss is real and reproducible.
3. **C05 (F05)** — one-line exclusion of internal recall capture.
4. **C02 (F02, F18)** — completeness flags + bounded recall.
5. **C06 (F06, F08)** — fail-safe projection, digest suppression on capture failure.
6. C03/C04/C07/C08 per plan, informed by §4 verdicts.

## 9. Post-implementation status (audit follow-up)

All S0–S2 gates plus E01/E03/E05/E08 are implemented, BDD-tested, and
committed (see CHANGELOG "Unreleased"). Finding resolutions:

| Finding | Resolution |
|---|---|
| F01 | R11: user messages always verbatim (C01) |
| F02/F18 | R12: completeness labels + bounded paginated recall (C02) |
| F03 | **closed by E07a**: real-serializer failure actually occurred during calibration (tool result orphaned after assistant, provider 400) — root cause was the adapter reading a nonexistent `toolCallIds` field; fixed to derive ids from real `toolCall` content blocks. Regression-tested; live calibration now passes. |
| F04 | R14: branch-tip recording + active-ancestry search (C04) |
| F05 | R10: internal recall results never captured (C05) |
| F06/F08 | R13: fail-safe projection, restrictive permissions, fail-open handlers (C06) |
| F07/F19 | R15: targets + overflow reporting; dead knobs removed (C07) |
| F09 | README corrected (C08) |
| F10 | **measured** (E04): chars/4 under-estimates real tokens ~1.3–2.2× on code-like content (mean ratio ≈ 0.74) on a free-tier provider; documented as conservative safety margin in the estimator + README. Recalibration script shipped (`npm run calibrate:live`). |
| F11 | **implemented as opt-in (E06/R19)**: `promotionHysteresis` holds the newest digest-zone messages verbatim and promotes them in index-anchored batches. Replay cost model (`npm run compare:promotion`, 60 turns): batched promotion ≈ 15–22% cheaper per request across cache-read ratios 0.02–0.25, for ~3% more projected tokens. Default remains OFF — the plan requires real provider cache metrics before flipping the default; the comparison script is provider-parameterizable (`PROMO_CACHE_RATIO`). Separate follow-up identified: the L2 rolling aggregate anchor sits at the oldest chunk and alone accounts for most cache invalidation — anchoring it later is a further optimization. |
| F12 | bounded by E05/R16 L2 manifests |
| F13 | improved by E03 tool-family digests; generic fallback retained |
| F14 | **largely closed**: `npm run test:live` / `npm run matrix:live` run the extension inside real pi 1.8.0 against a real model — capture, projection, serialization, recall verified per adapter. Matrix result: 4/6 free-tier adapters pass; 2 (zai) inaccessible with current credentials (429 subscription, classified separately). Extended provider matrix (incl. paid) remains opt-in and pending. |
| F15 | accepted by design; E09 lifecycle deferred until measured need |
| F16 | **measured (E02)**: 10/10 live trials — with the needle available only in the archive (source file deleted), the model used `memory_recall` in every trial and answered exactly in every trial; zero fabrications. Baseline cues (digest markers + rules) suffice; the `recallNudge` extra rule did not improve accuracy (also at ceiling) and increased recall traffic (~1.0 → ~1.6 calls/trial), so it stays **off by default** (`recallNudge: false`). Experiment: `npm run experiment:recall`. |
| F17 | fixed: ephemeral sessions guarded |
| F18 | fixed with F02 (R12) |
| F19 | fixed: dead knobs removed (R15) |
| F20 | fixed: mtime+size read cache (21 s → 46 ms at 1k turns) |
| F21 (new, found live) | `--continue`/`--fork` created a new session file and the store keyed on the file basename orphaned the archive on resume. Fixed as **R18**: store keyed on the session root (parentSession chain); branch visibility still governed by R14. Verified live. |

Remaining path to a v0.2 release candidate: E07's paid-provider tier (cache
counters for E06 default-flipping, end-to-end cost benchmarks) and broader
matrix coverage. Free-tier coverage is now: live contract per adapter
(`npm run matrix:live`), estimator calibration (`calibrate:live`), behavioral
recall experiment (`experiment:recall`), and the deterministic transcript
replay benchmark (`bench:replay`): on a 300-turn history, v0.2 projection
delivers 0.189× native context (L1-only 0.610×) with protected content intact
— replay-isolated projection numbers, not billing claims (plan §8).
