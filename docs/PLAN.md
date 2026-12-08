# pi-photon-hierarchical-memory — Implementation Plan

A pi.dev extension that shrinks agent context using ideas from **PHOTON / HierGen**
(Fujitsu, ACL 2026), as found in the reference repo
`Fujitsu-Kozuchi-PHOTON-Rebuilt-Ver`.

Source of the ideas: `runtime/inkling-profile.json`, `src/hiergen_model.h`,
`PHOTON-FORMAT.md` in that repository.

---

## 1. Findings carried over from PHOTON / HierGen

PHOTON shrinks the KV cache of a long-context LLM by replacing old context
with learned summary tokens while keeping a small verbatim window. The
mechanism, and what we borrow:

| # | PHOTON finding | Mechanism in the reference repo |
|---|----------------|--------------------------------| 
| 1 | Chunked hierarchical compression | Context split into `chunk_size=512`-token chunks; each chunk distilled into `prefix_tokens=16` learned summary tokens via low-rank projections (`chunk_down`: width→rank, `chunk_up`: rank→width, rank ≤ 256). Old context: 512 tokens of KV → 16 tokens ≈ **32× shrink**. |
| 2 | Asymmetric retention | Small full-fidelity windows survive compression: `active_turn_tokens=384` (current turn), `prompt_tail_tokens=128`, `retrieval_tokens=32` (verbatim string-match recall from the prompt), `tool_context_tokens=768`. |
| 3 | Tool output is never fabricated | Recent tool-call text stays verbatim in the local decode window ("the volatile tool result itself is never fabricated"). Compression applies only to static/old content; content the model must reproduce exactly stays raw. |
| 4 | Frozen base + tiny trained sidecar | Hierarchy weights calibrated in 112 training steps against a SHA-pinned base model; shipped as a portable `.photon` bundle (base GGUF + hierarchy sidecar + runtime config). |
| 5 | Salience weighting | Optional `photon.salience` per-channel vector modulates what gets compressed. |
| 6 | Speed recovery | `photon.mtp_steps` (1–4) in-block speculative decoding offsets the cost of the small local window. |
| 7 | Engineering discipline | Seamless chunk-boundary handoff via `transition_tail` / `rolling_tail`; compute-buffer trimming (CHANGELOG PR #12). |

**Transferable core idea for an agent harness:** context = hierarchy of
(verbatim recent window) + (lossy digests of old chunks) + (on-demand verbatim
recall of anything digested), with tool results pinned as never-fabricated.

Model-level mechanisms (learned low-rank projections, speculative decoding)
do not transfer to a harness extension — we transfer the *policy*: what to
keep, what to digest, how to recall, and the anti-fabrication rule.

---

## 2. Goal

Reduce context consumption in long agentic sessions without losing the
agent's ability to act correctly, by:

- keeping a verbatim recent window (active turn + fresh tool results),
- replacing older message chunks with stable, lossy digests,
- storing every tool result verbatim in a sidecar store,
- exposing a `memory_recall` tool so the agent can retrieve exact content
  on demand instead of carrying it in context.

Session files on disk are never modified — the shrinking is a **projection**
applied per LLM call, so history, forks, compaction, and exports stay intact.

---

## 3. Mapping PHOTON → pi extension mechanisms

pi hooks used (documented in pi `docs/extensions.md`, v1.8.0):
`context`, `context_with_system`, `tool_result`, `before_agent_start`,
`pi.registerTool`, `pi.registerCommand`, `ctx.modelRegistry.complete`,
`ctx.getContextUsage()`, `ctx.sessionManager`.

| PHOTON concept | pi extension mechanism |
|---|---|
| Local decode window (384 + 128 tok) | `context` hook: keep the most recent ~N tokens verbatim, untouched |
| Chunk → 16 summary tokens | `context` hook: replace older message chunks with digest lines |
| Tool context 768 / never fabricated | `tool_result` hook: save full result to JSONL store; in `context`, older tool results → one-line digest + store ID |
| PromptRecall (32 tok verbatim) | custom tool `memory_recall` — search the JSONL store, return verbatim original |
| Prefix-token budget as runtime config | extension config: `chunkTokens`, `keepRecentTokens`, `toolContextTokens`, `digestMaxTokens` |
| Salience vector | heuristics: error results and results referenced by later messages are pinned longer |
| Prefix-cache preservation | digests are immutable once written; only the moving tail changes between calls |
| MTP speculative decoding | N/A — model-level; skipped |
| Frozen base + trained sidecar | N/A — we use the live model (cheap-model digesting), no training |
| Buffer trimming / boundary handoff | token-estimation care; chunk boundaries aligned to user-message spans |

---

## 4. Project layout

```
pi-photon-hierarchical-memory/
  docs/
    PLAN.md            # this file
  (implementation, phase 1+)
  index.ts             # pi.on(...) wiring, extension entry
  store.ts             # JSONL sidecar store: {id, ts, tool, input, content, digest}
  digest.ts            # digest generation (heuristic fallback, cheap model in phase 2)
  project.ts           # context reshaper (the hierarchy projection)
  recall-tool.ts       # memory_recall custom tool (TypeBox schema)
  config.ts            # budget defaults + settings loading
  stats.ts             # token accounting for /photon-stats
```

Runtime location: `~/.pi/agent/extensions/photon-memory/` (global) or
`<project>/.pi/extensions/` (project-local). Store files live next to the
session file in the session directory: `photon-memory/<session-id>.jsonl`.

---

## 5. Configuration (defaults mirror PHOTON budgets)

```json
{
  "chunkTokens": 2048,
  "keepRecentTokens": 6000,
  "toolContextTokens": 3000,
  "digestMaxTokens": 60,
  "digestModel": "auto",
  "pinErrorResults": true,
  "enabled": true
}
```

- `keepRecentTokens` ≈ PHOTON `active_turn_tokens` + `prompt_tail_tokens`,
  scaled up for harness workloads.
- `toolContextTokens` ≈ PHOTON `tool_context_tokens`: total verbatim budget
  for recent tool results.
- `chunkTokens` ≈ PHOTON `chunk_size` (512), scaled to message granularity.
- `digestMaxTokens` ≈ the 16-prefix-token digest, expressed as text lines.
- `digestModel: "auto"` picks a cheap available model via
  `ctx.modelRegistry`; `"heuristic"` disables LLM digesting.

Loaded from `<config-dir>/photon-memory.json`, then
`<project>/.pi/photon-memory.json` overrides. Re-read on `session_start`.

---

## 6. Flow

### 6.1 Capture (`tool_result` hook)

On every `tool_result`:

1. Serialize `event.content` to text (truncate storage at a hard cap, e.g.
   64 KB, to bound the store).
2. Append `{id, ts, tool, input, content, isError}` to the session's JSONL
   store. `id` = short random ID.
3. Return `undefined` — do not modify the result here; shrinking happens
   later, at projection time.

The store is append-only and session-scoped. Forked sessions inherit the
parent's store path via a pointer entry written on `session_before_fork`.

### 6.2 Projection (`context` hook, per LLM call)

Walk `event.messages` newest → oldest, accumulating an estimated token count:

1. **Verbatim zone** — everything within `keepRecentTokens`. Never touched.
2. **Tool-result digest zone** — older tool results inside
   `toolContextTokens` total budget stay verbatim; beyond it, replace the
   message's tool-result text with:

   ```
   ⟨photon:digest id=ab12cd⟩ bash: grep -rn "photon" src/ — exit 0
   3 matches; first match: src/hiergen_model.h:3 "// Learned PHOTON hierarchy…"
   Full original available via memory_recall({id:"ab12cd"}).
   ```

   The digest line must contain: marker + id, tool name, command/input gist,
   outcome (exit code / error flag), and at most `digestMaxTokens` of
   extracted content.
3. **Chunk digest zone** — older user/assistant messages are grouped into
   ~`chunkTokens` spans (cut at user-message boundaries, mirroring pi's own
   compaction cut rule). Each chunk is replaced by digest lines:
   one per significant message (tool calls collapsed), plus a chunk header
   line. Phase 2 adds a second level: chunks older than the last K chunks
   merge into a rolling session summary (2-level hierarchy, PHOTON's
   "summary tokens of summary tokens").
4. Return `{ messages }`. Untouched lists return `undefined` so pi keeps
   the cached prefix.

Salience heuristics (PHOTON finding 5, translated):
- `isError` results are pinned until they fall out of the chunk zone.
- A tool result whose id appears in a later assistant message stays verbatim
  one extra chunk.
- User messages are never digested into obscurity: each user message keeps
  its first line verbatim as the chunk header.

### 6.3 Recall (`memory_recall` custom tool)

TypeBox input schema: `{ id?: string, query?: string, tail?: number }`.

- `id` → return the verbatim stored content for that ID.
- `query` → line-oriented substring search (case-insensitive) across the
  store, newest first; return matching snippets with their IDs, verbatim,
  bounded to `retrievalTokens` ≈ 2 KB (PHOTON `retrieval_tokens=32`, scaled).
- Output tells the agent it received the exact original.

### 6.4 Anti-fabrication rules (`before_agent_start`)

Append to the system prompt (via `event.systemPrompt` chaining):

```
Older tool outputs may appear as ⟨photon:digest id=…⟩ markers. A digest is
a lossy excerpt, not the original. To use exact values (paths, diffs,
numbers, error text) from a digested result, call memory_recall first.
Never quote a digest as if you had seen the full original.
```

### 6.5 Statistics (`/photon-stats` command)

`pi.registerCommand("photon-stats")`:
- current context tokens (`ctx.getContextUsage()`),
- tokens in verbatim zone / tool-digest zone / chunk-digest zone (estimate),
- store size, recall hit count,
- estimated savings vs unprojected context (estimated from stored raw sizes).

---

## 7. Phases

### Phase 1 — MVP, no LLM calls

- `tool_result` capture → JSONL store.
- Heuristic digesting only: first line of command/input, exit/error status,
  up to 2 content lines (prefer lines with paths, numbers, errors).
- `context` projection with fixed budgets.
- `memory_recall` (id + substring query).
- System-prompt rules, `/photon-stats`.
- Self-check: unit test for the projection walker (span grouping, budget
  accounting, digest format) and a store round-trip test.

Exit criteria: a long session with many tool results keeps estimated context
under budget while the agent can still recall exact earlier content on demand.

### Phase 2 — Hierarchical digesting with a cheap model

- `digestModel` resolution: cheapest available capable model via
  `ctx.modelRegistry`, honoring scoped models.
- Chunk summaries: batch each chunk's messages into one digest prompt,
  output ≤ `digestMaxTokens` per chunk; run digesting off the critical path
  (fire-and-forget between turns, `ctx.isIdle()` / `ctx.signal` aware).
- Rolling summary level: merge chunk digests older than the last K chunks;
  rewritten as *additions* (never edits) to preserve prefix cache.
- Digests remain immutable; a new pass appends a superseding digest and the
  projector uses the newest.

### Phase 3 — Tuning and integration

- Pin salience rules based on observed failures (results the model needed
  but had digested).
- Integrate with pi compaction: on `session_before_compact`, hand our store
  to the compaction prompt so summaries reference recall IDs; on
  `session_compact`, keep digests stable across the boundary.
- Measure: task success rate with/without extension on long sessions,
  tokens saved, recall round-trips per task.
- Optional: per-project budget overrides; `photon-memory off` command.

---

## 8. Risks and mitigations

| Risk | Mitigation |
|------|------------|
| Digests are lossy → agent acts on wrong details | Anti-fabrication system rules (§6.4) + mandatory recall tool; digests always carry the recall hint |
| Digest churn kills provider prefix caching | Digests immutable once written; projection only changes the moving tail (oldest zone re-digests are additions, not edits) |
| Token estimation drifts from provider counts | Prefer last assistant `usage` when available; estimate otherwise; keep a 15% headroom under budgets |
| Parallel tool execution ordering (`tool_result` interleaves) | Store writes are append-only per result; ordering never affects correctness of id-addressed recall |
| `context` hook contract (system messages excluded, prompt replayed by pi) | Only reorder/filter/replace body messages; never touch system messages; verify with `getCurrentSystemPrompt()` from `@earendil-works/pi-ai` |
| Store grows unbounded | Hard per-result cap (64 KB) + retention cap per session; recall searches stream the file |
| Model needs exact old content for long edits (write/edit diffs) | `toolContextTokens` covers recent write/edit results; write tool results are salience-pinned one extra chunk |

---

## 9. Explicitly out of scope (lazy line)

Learned projections, speculative decoding, `.photon`-style trained sidecars —
model-level PHOTON machinery. Not applicable to a harness extension; the
policy layer above is the transferable part.
