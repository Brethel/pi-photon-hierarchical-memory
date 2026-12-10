# Requirements — pi-photon-hierarchical-memory

Traceability: each requirement R# maps to BDD feature(s) in `tests/features/`
and is covered by unit tests in `tests/unit/` and the integration test in
`tests/integration/`.

## Functional

- **R1 — Verbatim capture.** Every completed tool result SHALL be appended,
  verbatim and append-only, to a JSONL sidecar store scoped to the session,
  before any shrinking is applied. Entries larger than `maxStoreEntryBytes`
  (default 65536) SHALL be stored truncated with a `truncated: true` flag.
  (Feature: `capture.feature`)

- **R2 — Verbatim recent window.** Projection SHALL leave the most recent
  `keepRecentTokens` (default 6000, estimated) of conversation messages byte
  for byte untouched. (Feature: `recent-window.feature`)

- **R3 — Tool-result digests.** Tool results older than the verbatim budgets
  SHALL be replaced by a stable digest line containing: the
  `⟨photon:digest id=…⟩` marker, store id, tool name, input gist, outcome
  (ok/error), at most `digestMaxTokens` of extracted content, and a recall
  hint. Digests SHALL be generated only from stored original content — never
  invented. Identical input SHALL always produce an identical digest
  (immutability for prefix-cache safety). (Feature: `tool-digests.feature`)

- **R4 — Structure preservation.** Projection SHALL NOT add, remove, reorder,
  or merge messages. Message count, order, and roles SHALL be unchanged, so
  assistant tool-call messages are never orphaned from their results. Older
  non-user message text SHALL be reduced to digest lines.
  (Feature: `structure-preservation.feature`)

- **R5 — Recall tool.** A `memory_recall` tool SHALL return the exact stored
  original for an id, or bounded (default 2048 chars) case-insensitive
  substring search results over the store, newest first, each with its id and
  verbatim text. (Feature: `recall.feature`)

- **R12 — Honest recall completeness (C02).** Recall SHALL distinguish
  capture completeness from retrieval completeness: a result truncated at
  capture time SHALL be labeled capture-incomplete, and a reply capped by the
  retrieval budget SHALL be labeled capped and expose the next offset.
  Concatenated pages SHALL reproduce the stored original exactly; page
  boundaries SHALL never split a surrogate pair. (Feature: `recall.feature`)

- **R13 — Fail-safe projection (C06).** A tool result whose original is not
  in the store (capture failed, capture skipped, or sidecar missing) SHALL
  NOT be replaced by a digest; it stays verbatim in the projected context.
  Capture and projection failures SHALL fail open with a bounded warning:
  context is left unmodified, nothing crashes, no evidence is destroyed.
  Store files SHALL be created with restrictive permissions (owner-only
  where the platform supports it). (Features: `store-safety.feature`,
  `structure-preservation.feature`)

- **R16 — Deterministic L2 manifests (E05).** When enabled (`l2: true`),
  spans of already-digested messages (never verbatim originals, never user
  messages) SHALL be collapsed into bounded chunk manifests: each manifest
  lists message-role histogram, tool-result and error counts, and the store
  ids of its members (capped list), so every dropped digest stays reachable
  via `memory_recall`. Chunk membership SHALL be anchored to absolute
  message index (deterministic and stable as history appends); the number of
  manifests SHALL be capped (`l2MaxManifests`) with older chunks merged into
  one aggregate line, so projected historical cost stays bounded under fixed
  configuration. Assistant tool-call messages and their results SHALL only
  ever be dropped together (no orphaned pairing). (Feature:
  `l2-manifests.feature`)

- **R17 — Compaction cooperation (E08).** Photon SHALL never cancel or
  replace pi's native compaction. On `session_compact`, Photon SHALL announce
  that its archive is retained and archived originals remain reachable via
  `memory_recall({query})`. Compaction summaries SHALL NOT be captured as
  tool results. (Feature: `store-safety.feature`)

- **R18 — Session-root store key (E07a).** The store SHALL be keyed on the
  session ROOT (the `parentSession` chain), not the current session file, so
  that resumed (`--continue`) and forked sessions keep and share the archive
  of their ancestors. Cross-branch visibility remains governed by R14
  ancestry filtering. (Feature: `store-safety.feature`)

- **R19 — Promotion hysteresis (E06).** When `promotionHysteresis` is
  enabled, digest-zone messages newer than a batch boundary SHALL be held
  verbatim and promoted in whole batches of `promotionHoldMessages`; the
  boundary SHALL be anchored to absolute message index multiples so batches
  are deterministic and stable as history appends. Default is OFF: enabling
  SHALL follow a measured provider cache trade-off
  (`npm run compare:promotion`). (Feature: `structure-preservation.feature`)

- **R15 — Truthful budgets (C07).** Budgets (keepRecentTokens,
  toolContextTokens, maxProjectedTokens) SHALL be treated as targets, never
  unconditional hard caps. Protected content (user instructions per R11,
  uncaptured originals per R13) takes precedence over budget pressure; when
  protection pushes the projection past `maxProjectedTokens`, stats SHALL
  report the overflow explicitly instead of silently weakening protection.
  The removed `pinErrorResults` knob (audit F19) SHALL be rejected as an
  unknown key. (Features: `config.feature`, `stats.feature`)

- **R6 — Anti-fabrication rules.** When the extension is active, the system
  prompt SHALL gain rules stating digests are lossy, exact values must be
  fetched via `memory_recall`, and digests must never be quoted as originals.
  (Feature: `anti-fabrication.feature`)

- **R7 — Configuration.** Budgets SHALL come from defaults, overridden by
  `<config-dir>/photon-memory.json`, then `<project>/.pi/photon-memory.json`.
  Invalid values (non-positive-integer budgets, unknown keys) SHALL be
  rejected with a clear error and defaults used. (Feature: `config.feature`)

- **R8 — Statistics.** A `/photon-stats` command SHALL report context token
  estimate, per-zone accounting, store size, and estimated savings, without
  modifying session state. (Feature: `stats.feature`)

- **R10 — No recursive capture.** Photon SHALL NOT capture the results of its
  own `memory_recall` tool into the store; they are derived views of existing
  records, not new evidence. (Feature: `capture.feature`)

- **R11 — User instructions verbatim.** Projection SHALL leave user messages
  byte-identical regardless of age or budget pressure: binding instructions
  may sit on any line, and no salience heuristic is trusted to preserve them.
  Correctness takes precedence over token savings. (Feature:
  `structure-preservation.feature`)

## Security / trust boundaries

- **R9 — Store safety.** The store SHALL live inside the session directory.
  Recall SHALL return only stored content as plain text (never executed).
  Search input SHALL be treated as literal text, never as a pattern that can
  traverse paths or expand. Store writes SHALL be size-capped to bound disk
  use. Project-local config SHALL only be read when the project is trusted.
  (Feature: `store-safety.feature`)
