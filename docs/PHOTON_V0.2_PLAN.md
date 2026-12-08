# Photon v0.2 Development Plan

**Release theme:** Correctness first, measurable context efficiency second  
**Project:** `pi-photon-hierarchical-memory`  
**Status:** Proposed engineering backlog; maintainer approval required  
**Review basis:** Supplied v0.1 README and prior architectural review; no implementation-level audit or independent execution of the reported 75 tests.

## 1. Release objective

Make Photon a reliable, deterministic context-projection layer for long-running Pi coding sessions. Protect instructions and message integrity, make archived evidence recoverable without ambiguity, bound context growth, and establish whether compression improves actual inference economics.

**Product promise:** Shrink the context. Keep the receipts.

The release must not require an additional LLM, embeddings, a database service, Bubo, or model modifications. Preserve the existing lightweight installation model and keep optional integrations independent.

## 2. Prioritization and confidence

Fix verified correctness problems first; investigate suspected defects before modifying code. Within correctness work, prioritize risk to task integrity and evidence recovery. After correctness gates pass, order enhancements by expected value divided by implementation effort.

- **P0:** Correctness or safety gate; resolve or document a verified non-issue before release.
- **P1:** High-value enhancement or release validation; implement unless evidence justifies deferral.
- **P2:** Optional enhancement; implement only if time and measurements justify it.
- **Deferred:** Explicitly outside v0.2 unless newly discovered evidence changes priorities.
- **Confidence:** High = directly supported by the README, established protocol behavior, or mathematics; Medium = plausible but requires code or runtime verification; Low = speculative opportunity.
- **Finding status:** Documented limitation, design risk, suspected defect, or enhancement. A high-confidence risk is not proof of a defect.
- **Value:** 1–5, from marginal improvement to major impact on correctness, adoption, or inference economics.
- **Effort:** 1–5, from small localized change to substantial cross-component work. Relative estimates, not schedules.
- **V/E:** Value divided by effort; subjective planning heuristic, not a measured ROI. P0 gates override V/E; dependencies override ordering within a phase.

## 3. Architectural invariants

1. Pi's original session history remains authoritative and unmodified by Photon.
2. The projected context is derived, disposable, and reconstructible.
3. Digests are lossy navigation aids, never authoritative evidence.
4. Recall returns original stored content or explicitly reports why it cannot; partial results must never masquerade as complete results.
5. User instructions, provider message structure, and active branch boundaries survive projection.
6. New summaries do not recursively become independent original evidence.
7. Context budgets account for all projected messages, not only historical tool output; mandatory protected content takes precedence over unsafe truncation.
8. Do not trade correctness for lower token counts. Measure actual provider cache behavior and total task cost.
9. Deterministic processing remains the default. No mandatory additional inference calls or external service.
10. A failed projection or unavailable archive must not silently destroy access to evidence.
11. Keep Bubo optional and independent. Photon handles working context; Bubo handles persistent project knowledge. Neither project should require the other.

## 4. Findings register: correctness first

| ID | Finding | Status | Confidence | Priority | Value | Effort |
|---|---|---|---|---|---:|---:|
| F01 | Reducing user messages to their first line plus digest can erase binding constraints. | Documented design risk | High | P0 | 5 | 2 |
| F02 | Hard capture cap and bounded recall contradict unqualified exact-original claims. | Documented limitation | High | P0 | 5 | 2 |
| F03 | Projection can violate tool-call/result pairing, structured content, or provider ordering. | Suspected defect | Medium | P0 | 5 | 3 |
| F04 | Chronological archive search may expose results from unrelated session branches. | Suspected defect | Medium | P0 | 5 | 3 |
| F05 | Capturing `memory_recall` results may create duplicate/recursive evidence. | Suspected defect | Medium | P0 | 4 | 1 |
| F06 | A digest must not replace an original that was not successfully captured or cannot be resolved. | Design risk | High | P0 | 5 | 2 |
| F07 | Pinning errors and accumulating digests can exceed the intended total context budget. | Design risk | High | P0/P1 | 5 | 3 |
| F08 | Archived output can contain secrets, hostile instructions, or cross-session information. | Design risk | High | P0 | 5 | 2 |
| F09 | README overstates native compaction data loss, cache preservation, and anti-fabrication guarantees. | Documentation issue | High | P0 | 4 | 1 |
| F10 | Existing char/4 token estimates can diverge materially from provider token accounting. | Documented limitation | High | P1 | 4 | 2 |
| F11 | Immutable digests alone do not preserve the prefix when older verbatim messages are replaced. | Design limitation | High | P1 | 5 | 3 |
| F12 | L1 digest growth remains linear in historical message count without an aggregate cap. | Mathematical design risk | High | P1 | 5 | 3 |
| F13 | Generic salience heuristics can miss tool-specific semantic information. | Design limitation | Medium | P1 | 4 | 2 |
| F14 | Mock harness tests do not demonstrate compatibility with real Pi/provider serialization. | Validation gap | High | P1 | 5 | 3 |
| F15 | Sidecar duplicates canonical history and requires lifecycle, integrity, and privacy controls. | Design trade-off | High | P1 | 3 | 3 |
| F16 | Recall availability does not guarantee the harness/model will use it when necessary. | Behavioral design risk | High | P1 | 5 | 2 |

F16 is reinforced by maintainer dogfooding feedback from Bubo: the main observed shortcoming so far is infrequent invocation by the harness. This is not evidence that Photon currently exhibits the same problem. It is a reason to test actual recall behavior rather than merely tool availability.

## 5. Phase 0 — Baseline audit (mandatory before implementation)

- [ ] Record the starting Git commit, Pi version, Node runtime, and supported provider adapters.
- [ ] Run the existing acceptance, unit, and integration suites using the repository's actual commands; record actual results (README reports 75 passing).
- [ ] Map R1–R9 and existing feature files to the findings above; extend rather than duplicate requirements.
- [ ] Inspect `context`, `tool_result`, `before_agent_start`, recall registration, session identity, config loading, and error handling.
- [ ] Verify the current Pi session/branch APIs, compaction semantics, and serialization contract against the installed target version.
- [ ] Classify every finding as confirmed, disproved, partially mitigated, or unresolved, citing code paths and tests.
- [ ] Capture a representative tool-heavy session as a sanitized replay fixture; establish baseline token estimates, projection latency, recall behavior, and archive size.

**Exit criteria:** validated findings register, reproducible baseline, regression fixtures, and no speculative refactors. Existing passing tests are not proof that a newly identified scenario is covered.

## 6. Phase 1 — Correctness and trust gates (P0)

### C01 — Preserve binding instructions (F01)

**Priority:** first; **confidence:** high; **V/E:** 5/2 = 2.5.

Preserve complete user messages by default. Do not infer that a user's first line contains all constraints. Treat system/developer instructions and provider-required content as protected. If a later explicit opt-in permits compression of user-supplied reference material, preserve its provenance and make it recallable; do not conflate reference material with instructions.

If protected content alone exceeds the safe budget, report an unsatisfiable budget and defer to a supported compaction/overflow strategy instead of silently weakening instructions.

**Acceptance:**
- Given an old multiline user task with a prohibition on deleting data in its last line, when projection runs, then the entire instruction remains verbatim.
- Given a user correction that supersedes an earlier instruction, then both are preserved in chronological order.
- Given protected content exceeding the configured budget, then the overflow is explicitly reported and no binding instruction is silently removed.

### C02 — Make recall fidelity and completeness explicit (F02, F06)

**Priority:** P0; **confidence:** high; **V/E:** 5/2 = 2.5.

Implement bounded, paginated retrieval and distinguish capture completeness from response completeness. Prefer the canonical Pi session entry as a fallback for sidecar-truncated content, if the API provides stable references and faithful recovery. If that is impossible, report the limitation rather than reconstructing missing text.

Proposed schema (adapt to existing public tool conventions):

```ts
interface RecallRequest {
  id: string;
  offset?: number;
  limit?: number;
}
interface RecallResponse {
  id: string;
  content: string;
  verbatim: boolean;
  captureComplete: boolean;
  retrievalComplete: boolean;
  offset: number;
  nextOffset: number | null;
  storedLength: number;
  originalLength?: number;
  source: "sidecar" | "session";
  historical: true;
}
```

Define offsets precisely (e.g., UTF-16 code units for the TypeScript API, without splitting surrogate pairs, or UTF-8 byte offsets with validated boundaries). Never describe decoded text as byte-identical to a serialized JSON representation. Preserve structured/non-text content or explicitly exempt it from compression until supported. Retain backward compatibility for existing `memory_recall(id)` calls.

**Acceptance:** oversized and Unicode-heavy results; full retrieval across pages; unknown IDs; invalid offset/limit; truncated capture; unavailable session fallback; and stale/corrupt references. Concatenated pages must reproduce the captured source exactly under the defined representation. No digest is emitted unless its original is resolvable or its incompleteness is explicitly represented and accepted by policy.

### C03 — Preserve provider message integrity (F03)

**Priority:** P0; **confidence:** medium; **V/E:** 5/3 = 1.67.

Verify and preserve tool call IDs, tool result association, role, ordering, parallel calls, structured content, signed reasoning blocks, and provider-specific metadata. Do not modify opaque reasoning/signature blocks. If a message group cannot be safely projected, preserve it or use Pi's supported transformation mechanisms.

**Acceptance:** replay fixtures for parallel calls, mixed text/image results, tool errors, cancelled calls, resumed sessions, and reasoning blocks. The projected message sequence must pass Pi/provider serialization without orphaned calls or results. A no-op projection should return `undefined` as documented.

### C04 — Respect active session ancestry and historical semantics (F04)

**Priority:** P0; **confidence:** medium pending verification; **V/E:** 5/3 = 1.67.

Associate records with stable session-entry IDs and session/branch ownership. Restrict default search to active ancestry. Explicit cross-branch access, if ever supported, must be opt-in and labeled. Historical file output must not be confused with the current working tree.

Use Pi's supported session traversal API rather than relying on wall-clock ordering. Account for forks, resume, branch changes and native compaction. An old result may remain valid historical evidence even when the current file differs.

**Acceptance:** divergent branches with contradictory test results; resume a prior branch; explicit ID lookup for inaccessible records; two sessions with similar IDs; and old file content after an edit. Default retrieval must never return unrelated branch/session results.

### C05 — Prevent recursive capture (F05)

**Priority:** P0; **confidence:** medium; **V/E:** 4/1 = 4.0.

Verify whether Photon captures its own recall/statistics output. If so, exclude internal recall results from independent capture or represent them as references to the original record. Preserve their actual role and content in Pi's canonical session. If a recalled result later ages out of context, reuse its original ID and range rather than creating a new authoritative record.

**Acceptance:** recall the same record repeatedly; archive entry count does not grow merely because of recall; old recall results remain navigable; no infinite or cyclic reference chain.

### C06 — Fail safely and protect the archive (F06, F08)

**Priority:** P0; **confidence:** high regarding risks; **V/E:** 5/2 = 2.5.

Check capture durability before projection. Use restrictive permissions where supported, validate paths and IDs, isolate sessions, maintain existing trusted-project configuration policy, and never introduce new external transmission. Treat archived text as untrusted tool data, not instructions. Keep diagnostics free of raw secrets and avoid logging complete tool outputs. Document that local history can contain sensitive data and that same-user access is not a separate security boundary.

Handle malformed JSONL records, disk-full conditions, permission failures, interrupted appends, duplicate IDs, and missing sidecars. Do not silently replace an uncaptured original with an unresolvable digest. Prefer preserving affected messages or failing open to Pi's unmodified context with a bounded warning. If doing so exceeds provider limits, surface that condition rather than pretending success.

**Acceptance:** injected write failures, corrupt lines, invalid config, traversal-like IDs, hostile marker-like content in tool outputs, missing archive, and interrupted append. No cross-session disclosure, no phantom successful capture, no uncaught projection crash in normal recoverable cases.

### C07 — Define truthful budget and pinning behavior (F07)

**Priority:** P0 policy; P1 hierarchy implementation; **confidence:** high; **V/E:** 5/3 = 1.67.

Separate the recent-window, historical tool, historical non-tool, pinned-error, and total projected budgets. Account for digest/marker overhead and tool schemas where observable. Establish whether budgets are targets, caps, or minimum retention windows. Avoid contradictory settings. A pinned error should have a bounded lifecycle; do not allow every resolved error to remain permanently pinned.

**Acceptance:** many pinned errors, a single oversized recent message, numerous tiny old results, and an oversized protected instruction set. Stats distinguish ordinary budget use from explicitly reported protected-content overflow. Never claim an unconditional hard cap when preservation requirements make it impossible.

### C08 — Correct README claims (F09)

**Priority:** P0; **confidence:** high; **V/E:** 4/1 = 4.0.

- Native Pi compaction generally preserves original session history; distinguish model-visible context from on-disk history. Verify against the supported Pi version.
- Say "on-demand verbatim retrieval of captured content, with explicit completeness" rather than promising every original is always recoverable.
- Say "immutable digests may help prefix stability; promotion can invalidate cached suffixes" rather than guaranteeing cache preservation.
- Say "recall guidance and explicit provenance reduce fabrication risk" rather than claiming a model cannot fabricate.
- Clearly describe heuristic textual projection as inspired by PHOTON, not a reproduction of learned model-level KV compression.
- Link the research paper and supported Pi version; replace test badge counts only after the suite actually runs.

**Acceptance:** public documentation matches verified behavior and limitations; no invented benchmark or performance claim.

## 7. Phase 2 — Enhancements ranked by value-to-effort

The following order applies after P0 verification/fixes. Benchmark instrumentation precedes tuning even when its numeric score is lower. Scores are estimates and should be revised after the baseline audit.

| Order | ID | Enhancement | Value | Effort | V/E | Confidence | Priority |
|---:|---|---|---:|---:|---:|---|---|
| 1 | E01 | Expand `/photon-stats` and machine-readable accounting | 5 | 2 | 2.50 | High | P1 |
| 2 | E02 | Recall discoverability, behavioral evaluation and bounded reminders | 5 | 2 | 2.50 | High | P1 |
| 3 | E03 | Tool-specific deterministic digests | 4 | 2 | 2.00 | Medium | P1 |
| 4 | E04 | Calibrated token estimation | 4 | 2 | 2.00 | High | P1 |
| 5 | E05 | Deterministic L2 manifests and global budget enforcement | 5 | 3 | 1.67 | High | P1 |
| 6 | E06 | Cache-aware promotion hysteresis | 5 | 3 | 1.67 | High risk; medium benefit | P1 |
| 7 | E07 | Real Pi/provider contract and workload benchmarks | 5 | 3 | 1.67 | High | P1 |
| 8 | E08 | Native compaction cooperation | 4 | 3 | 1.33 | Medium | P1 |
| 9 | E09 | Archive indexing and lifecycle improvements | 3 | 3 | 1.00 | Medium | P2 |

### E01 — Make benefits observable

Extend `/photon-stats` and optionally a JSON output mode to expose:

- Current projected and unprojected context token estimates, by retention tier and protected content.
- Compression ratio and cumulative estimated tokens avoided (compare equivalent pre/post projection requests; label as estimates, not billing savings).
- Digest promotions, pinned errors, budget overflows, and projection latency.
- Archive bytes, original captures, truncated captures, write failures, and duplicate references.
- Recall calls, success/miss/partial counts, bytes returned, and query-to-recall latency.
- Provider input/cache-read/cache-write/output token counts when actually exposed by Pi. Missing metrics must be `null` or unavailable, never zero by assumption.

Do not log raw tool contents in telemetry. Keep local stats lightweight and reset/segment counters correctly on session resume.

**Acceptance:** deterministic synthetic fixture with known counts; correct handling of no-op requests and unavailable provider usage; no secret-bearing raw payloads in exported metrics.

### E02 — Make recall used, not merely available

A memory tool that the agent seldom invokes is not a useful memory policy. This is the lesson from Bubo's ongoing dogfooding, and Photon can test it directly.

Prefer context-local cues to unconditional reminders: each digest should expose a compact ID, result type, historical scope, and the specific reason to recall (exact value, complete error, source text, command output). Make the tool description concise and actionable. Ensure the instruction layer distinguishes current-state inspection from historical recall.

Investigate supported Pi hooks for deterministic retrieval when the agent explicitly refers to a known digest ID. Do not inject arbitrary historical content, repeatedly nag the model, automatically call another LLM, or force recall on every turn. Any automatic expansion must be opt-in, bounded, branch-safe, and observable. The initial v0.2 improvement should be the least invasive cue that measurably improves recall behavior.

**Behavioral test:** use identical tasks in which necessary information appears only in an aged archived result. Test baseline cues versus improved cues; count successful required recall, unnecessary recall, unsupported quotes, stale-state use, additional tokens, and task completion. Include negative controls where rereading the working tree is the correct action and recall is unnecessary. A target such as at least 90% required-recall success may be proposed after measuring the baseline; do not equate more calls with better outcomes.

### E03 — Tool-specific salience

Start with structured metadata and deterministic extraction, retaining a generic fallback. Verify actual Pi tool identifiers and metadata rather than assuming that `grep` is always a distinct tool.

| Tool family | Preferred digest fields |
|---|---|
| Shell | Command gist, exit status, errors, final outcome |
| Read | Path, range, content kind, symbols or headings |
| Search | Query, match count when known, paths, selected hits |
| Edit/write | Path, operation, outcome; no fabricated diff |
| Test | Actual counts/status, failed test identifiers |
| Recall | Original ID, range, completeness, historical scope |

Do not infer success merely from the presence of an optimistic word. Mark missing metadata unknown. Avoid leaking secrets in command gists. Preserve digest IDs and deterministic rendering across repeated projections, with a versioned digest strategy if semantics change.

**Acceptance:** representative fixtures, adversarial output, no metadata fabrication, bounded output, deterministic repeatability, and successful retrieval of omitted details.

### E04 — Calibrate token estimates without dependency bloat

Keep a dependency-free estimator as a fallback. Compare it against provider-observed token usage for code, JSON, prose, Unicode, and tool-heavy messages. Consider provider-supported tokenizers or a conservative configurable estimator only if measurement justifies it. Account for tool schema/system overhead separately where possible.

**Acceptance:** publish estimation error distribution on a sanitized corpus; handle providers with no usage reporting; use a documented safety margin rather than promising exact counts.

### E05 — Deterministic L2 hierarchy and bounded projected history

Do not add a cheap-model summarizer before testing deterministic hierarchical indexing. Group older L1 digests into stable chunks with child references, sequence/ancestry range, salient paths, command outcomes, errors, and unresolved activities where reliably available. Treat L2 as an index, not an authoritative account of the session.

```mermaid
flowchart TD
    A[Canonical Pi session]:::thing
    B[Capture / index]:::moment
    C[Original archive references]:::thing
    D[L1 individual digests]:::description
    E[L2 chunk manifests]:::description
    F[Budgeted context projection]:::moment
    G[Recent verbatim messages]:::thing
    H[LLM context]:::infra
    I[Recall operation]:::moment
    A --> B --> C
    C --> D --> E
    A --> G --> F
    D --> F
    E --> F --> H
    H --> I --> C
    classDef moment fill:#FFB6C1,color:#222,stroke:#777
    classDef role fill:#FFFF99,color:#222,stroke:#777
    classDef thing fill:#CCFFCC,color:#222,stroke:#777
    classDef description fill:#ADD8E6,color:#222,stroke:#777
    classDef infra fill:#DCDCDC,color:#222,stroke:#777
```

*Color syntax: Coad-inspired pink = activities, yellow = roles, green = identifiable records/entities, blue = descriptions/classifications, gray = technical infrastructure (extension). Labels remain meaningful without color. Conceptual target architecture, not a source-level diagram.*

L2 must itself have a bounded projected representation. Do not simply replace unbounded L1 growth with unbounded L2 growth. Use a capped manifest window, bounded higher-level index, or explicit searchable catalog for omitted chunks. Preserve at least a stable navigation path from the projected context or recall tool to every retained original. Protect instruction integrity and active ancestry throughout. Stable references must survive regrouping.

**Acceptance:** 100, 1,000 and 10,000 synthetic tool results; projected historical digest cost remains bounded under fixed configuration; original IDs and search remain usable; no cycles; deterministic manifests; branch-safe resume; no extra LLM calls. Protected-content overflow is separately reported.

### E06 — Cache-aware promotion hysteresis

Changing a previously verbatim result can invalidate the provider's cached suffix. Preserve stable prefixes where possible by promoting aging records in batches, using low/high watermarks or another measured strategy. Keep the existing per-call strategy available for comparison and rollback. Do not delay mandatory budget enforcement or move content out of order for cache convenience.

**Acceptance:** replay identical histories across immediate and batched promotion; quantify earliest changed prefix, projected tokens, actual cache read/write counts where available, and total billed or normalized cost. Enable a new default only when the measured trade-off is favorable; keep provider-specific configuration if required.

### E07 — Real integration and task benchmarks

Start this work early as a baseline; complete it after E05/E06. Use a real supported Pi harness, not only a mock. Run automated serialization/contract tests across the supported adapter matrix; live paid provider tests may be opt-in with clear cost controls. Do not claim support for an untested provider.

Compare identical tasks/configurations where feasible:

1. Native Pi, default compaction.
2. Photon v0.1 / L1 immediate projection.
3. Photon v0.2 / L1 + deterministic L2.
4. Photon v0.2 / cache-aware batched promotion, when enabled.

Use both fixed transcript replay (isolates projection) and repeated end-to-end agent tasks (captures behavioral changes). Record model/version, Pi version, fixture, config, cache policy, run count, and variability. See Section 8 for metrics and gates.

### E08 — Cooperate with native compaction

Inspect actual Pi compaction extension hooks and supported behavior. Preserve a route to archived results when native compaction occurs. Reuse existing references where possible, without editing canonical session history or claiming replacement of compaction until integration is tested. Keep the native fallback available when protected content exceeds budget.

**Acceptance:** manual `/compact`, automatic compaction, branch summary, resume after compaction, disabled Photon, and missing archive. No duplicate capture or broken references; native Pi remains usable. If the installed Pi API cannot support safe integration, document the limitation and defer rather than adding brittle monkey patches.

### E09 — Archive indexing and lifecycle (conditional)

Measure lookup cost and disk growth before adding a new storage engine. Consider a lazily rebuilt in-memory ID index, session-entry reference index, or byte-offset index over JSONL. Compare against using Pi's canonical session file as the source of truth; preserve an independent sidecar only where justified by fidelity, speed, or API stability. No mandatory SQLite dependency for Photon unless evidence changes the trade-off.

Document retention/deletion behavior, cleanup, migration and recovery. Do not silently purge originals still referenced by active digests. Offer explicit maintenance operations with safe defaults if necessary.

**Acceptance:** reopen/rebuild after interruption; malformed lines; large archive; lookup benchmark; cleanup does not break live references; session deletion behavior is documented. Proceed only if baseline search or storage costs justify this enhancement.

## 8. Benchmark and release gates

### Workload scenarios

| Scenario | Failure or value measured |
|---|---|
| Multi-turn refactor with late constraint | Instruction integrity |
| Old grep/read result needed for exact symbol or value | Required recall success and fidelity |
| Large/truncated Unicode tool result | Capture completeness and pagination |
| Contradictory test results on different branches | Active ancestry isolation |
| File edited after an archived read | Historical vs current-state correctness |
| Repeated recall and failed recall | Deduplication and recovery |
| Parallel tool calls and multimodal result | Provider message validity |
| Thousands of historical tool results | Bounded L2 projection |
| Repeated tool-heavy calls with provider cache | Actual cost/latency trade-off |
| Manual/native compaction and session resume | Compatibility and durability |
| Disk failure or corrupt archive | Fail-safe projection |

### Metrics

- Task completion and correctness under equivalent constraints.
- Instruction violations, unsupported exact quotes, stale-state mistakes, and cross-branch retrieval errors.
- Required recall success and unnecessary recall rate.
- Estimated and observed input tokens, cached read/write tokens, output tokens, total cost per completed task, and wall-clock latency.
- Projection p50/p95 latency, archive lookup p50/p95 latency, archive size, and process overhead.
- Maximum projected historical digest tokens and protected-content overflow count.

### Proposed release criteria

- All confirmed P0 defects fixed or explicitly mitigated with regression tests; disproved findings documented.
- Existing tests pass, plus new acceptance scenarios; publish actual counts from CI.
- No loss of binding user instructions, no broken tool call/result pairing, no cross-branch leakage in the test suite.
- All successful exact-recall fixtures faithfully return the expected captured content; partial/unavailable content explicitly labeled.
- No unresolved digest introduced by a simulated capture failure.
- L2 history remains bounded in the synthetic stress suite, with separately documented protected-content exceptions.
- At least one reproducible real Pi workload demonstrates meaningful projected-context reduction without task correctness regression; measure total cost/cache trade-off rather than promising universal savings.
- Any performance or recall rate threshold beyond these gates must be calibrated and approved after baseline measurement. Publish unfavorable results as well as favorable ones.

## 9. Implementation sequencing

| Stage | Work | Dependency / exit gate |
|---|---|---|
| S0 | Baseline audit; establish replay fixtures and initial E01 metrics | Verified findings and actual baseline |
| S1 | C01, C02, C05, C06 | Instructions and evidence integrity |
| S2 | C03, C04, C07, C08 | Message structure, branch safety, documented policy |
| S3 | E01, E02, E03, E04 | Observability, behavioral recall and estimator calibration |
| S4 | E05, E06 | Bounded hierarchy and measured promotion policy |
| S5 | E07, E08 | Real harness validation and supported compaction interaction |
| S6 | E09 if justified; documentation, regression checks, release candidate | Maintainer approval |

Small independent fixes can run in parallel if they do not change the same contracts. Do not start L2, caching changes, or compaction integration while source references and message integrity remain unresolved.

## 10. Deferred scope

- Cheap-model summaries or recursively generated summaries: evaluate only after deterministic L2 fails a measured workload.
- Vector embeddings, external retrieval services, neural KV compression, learned projections, model surgery, and fine-tuning.
- Cross-session semantic knowledge consolidation (Bubo's independent responsibility).
- Mandatory Bubo integration. Possible later experiment: explicitly retain verified durable engineering decisions through Bubo, not bulk tool output or lossy summaries. Measure whether the agent actually invokes retention/recall before building deeper coupling.
- New storage engine, arbitrary cross-branch search, and broad UI dashboards absent demonstrated need.
- Automatic retrieval based on an additional model call. A local, bounded, deterministic policy may be tested first under E02.

## 11. Agentic implementation protocol

Follow the project's established requirements → BDD acceptance → unit → implementation → integration sequence. Extend R1–R9 with stable new IDs or subrequirements according to the existing convention. Every change should identify its finding, acceptance scenario, test evidence, and affected files. Keep BDD feature files and documentation in sync. Add failure-path tests before fixes where practical.

Do not invent current source behavior or public APIs. Do not replace working code solely because a design risk was identified in this review. Avoid unrelated refactoring, extra dependencies, and unmeasured optimizations. Preserve configuration compatibility or provide documented migration. Keep feature flags for experimental policies. Record actual test commands and outcomes, including failures; never fabricate benchmark results.

Maintain consistent semantic colors in all added architecture diagrams using the project's Coad-inspired convention; include semantic labels and an accessible legend. The exact hex palette in Section 7 is a proposal; use the project's canonical palette if different.

## 12. Final recommendation

Release v0.2 should establish that Photon preserves instructions, retrieves evidence honestly, respects session boundaries, and bounds its projected historical context. Then demonstrate value through real workload metrics and actual recall behavior.

The most important new cross-project lesson is behavioral: **a memory tool is useful only when it is used at the right time.** Bubo's dogfooding feedback warrants an explicit Photon recall-utilization test, not premature integration or indiscriminate tool-call enforcement.

**Confidence and limitations:** High confidence in the architectural principles, documented limitations, and need for behavioral validation. Medium confidence in the suspected implementation defects and proposed enhancement effort. All scores, API shapes, priorities, benchmark workloads, and release gates are recommendations; adapt them to verified source behavior and maintainer decisions. No source audit, test execution, or provider benchmark was performed for this plan.
