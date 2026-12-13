# Changelog

## 0.2.2

- `npm run build` preflight: a clear error message when run from an unpacked
  package without tests (pre-0.2.1 tarballs) instead of a raw
  MODULE_NOT_FOUND. Also ships `scripts/` in the package.

## 0.2.1

- Ship `tests/` in the package: `npm run build` (`npm test && npm pack`) now
  works from any unpacked copy, not only a repo checkout (found on Debian
  where the tarball had no tests). Package grows 23 kB → 54 kB.

## 0.2.0 — correctness first, measurable efficiency second

Correctness gates C01–C08 and enhancements E01–E08 of the v0.2 plan
(docs/PHOTON_V0.2_PLAN.md), validated by the Phase 0 audit
(docs/PHOTON_V0.2_AUDIT.md) and live pi harness tests. Requirements R1–R19.

- F20: store read cache — projection at 1000 turns down from ~21 s to ~46 ms.
- F17: ephemeral sessions (no session file) no longer crash capture; they are
  skipped with no store.
- R10: results of `memory_recall` are no longer re-captured (no archive growth
  per recall).
- R11: user messages are now always kept verbatim in projection (binding
  instructions can no longer be lost to digesting; audit F01/C01).
- R12: memory_recall reports honest completeness (captureComplete,
  retrievalComplete) and paginates oversized originals with offset/limit;
  recall-by-id is bounded (audit F02/F18).
- C03: provider message-integrity fixtures — parallel calls, non-text parts,
  multi-part text (pairing, images and reasoning blocks never rewritten).
- C04/R14: branch tip recorded at capture; default query search restricted
  to the active session branch (audit F04).
- C07/R15: budgets documented as targets with explicit overflow reporting;
  dead `pinErrorResults` knob removed (rejected as unknown key, audit F19).
- C08: README claims corrected to match verified behavior (audit F09).
- E01: `/photon-stats` gains machine-readable `json` mode, lifecycle
  counters (captures/recalls/failures), archive size, budget accounting.
- E03: tool-family digests — tool `details` captured; family-aware gists for
  bash/read/grep/find/ls/edit/write (verified against pi 1.8.0 schemas).
- E05/R16: deterministic L2 manifests — old digests collapse into bounded
  chunk manifests (capped count + aggregate line); chunk membership anchored
  to absolute message index; assistant/result groups dropped only whole;
  every dropped digest stays reachable by id or search; `l2: false` restores
  per-message digests.
- E08/R17: native compaction cooperation — archive route announced on
  `session_compact`; compaction never cancelled or replaced; summaries never
  captured.
- E07a: live contract smoke test (`npm run test:live`, opt-in) — the
  extension runs inside real pi 1.8.0 with a real model; capture,
  serialization, and recall verified end to end.
- R18: store keyed on the session ROOT (parentSession chain) — `--continue`
  and `--fork` no longer orphan the archive (defect found and fixed live
  during E07a).
- `typebox` added to dependencies (tool-parameter schema now enforced in all
  environments; empty recall calls rejected at schema level).
- E02 measured: live behavioral experiment (10 trials, opt-in
  `npm run experiment:recall`) — required-recall success 100%, zero
  fabrications; the experimental `recallNudge` rule (off by default) showed no
  accuracy benefit and more recall traffic.
- Search-excerpt fix (E02 finding): oversized query hits are excerpted around
  the first match instead of head-capped — a needle deep inside a large entry
  is now findable via `memory_recall({query})` (previously the model could
  search and still fail to find it).
- E06/R19: optional promotion hysteresis (`promotionHysteresis`, default off)
  — newest digest-zone messages held verbatim and promoted in index-anchored
  batches. Replay cost model: ≈15–22% cheaper per request for cache-read
  ratios 0.02–0.25, at ~3% more projected tokens. Compare for your provider
  with `npm run compare:promotion`; flip the default only on real provider
  metrics.
- E07: contract matrix across free-tier adapters (`npm run matrix:live`) —
  4/6 pass, 2 inaccessible with current credentials (classified separately,
  not contract failures). Deterministic transcript-replay benchmark
  (`npm run bench:replay`): identical 300-turn history projects to 0.189×
  native context with v0.2 defaults (0.610× with L1-only), protected content
  verbatim.

Deferred pending real-world measurement (per plan §11 — no unmeasured
policy changes): paid-provider tier of E07 (real cache counters for the
promotion-hysteresis default flip, end-to-end cost benchmarks); E09 archive
indexing (superseded by the F20 read cache; revisit only on measured need).

## 0.1.0

Initial release. Hierarchical memory shrinking for pi agent context:
tool-result capture, digest projection, recall tool (`memory_recall`),
anti-fabrication rules, `photon-stats` command.
