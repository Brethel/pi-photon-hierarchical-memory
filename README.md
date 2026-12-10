# pi-photon-hierarchical-memory

> **Hierarchical memory shrinking for [pi](https://pi.dev) coding agents** — a context-extension that keeps the recent window verbatim, digests older tool results into stable recallable markers, and makes quoting a lossy digest as the original hard (prompt rules + recall hints; no prompt can make fabrication impossible).
>
> * Inspired by the **PHOTON / HierGen** policy layer (Fujitsu, ACL 2026) — no model surgery, no training, no sidecar weights. Just the retention policy that makes hierarchical memory work, applied at the harness level.

[![pi.dev](https://img.shields.io/badge/pi.dev-extension-8A2BE2)](https://pi.dev)
[![Tests](https://img.shields.io/badge/tests-node--test%20suites%20passing-2EA44F)](package.json)
[![BDD](https://img.shields.io/badge/spec-10%20feature%20files-00599C)](tests/features/)
[![License: BSD 3-Clause](https://img.shields.io/badge/license-BSD_3--Clause-blue)](LICENSE)

[![Ko-fi](https://img.shields.io/badge/Ko--fi-Support%20the%20project-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/brethel)

---

## Why

Long agentic sessions drown their own context. By turn 40, half the window is tool output from turns 5–20 that the model will never look at again — yet every token of it rides along on every call, taxing cost, latency, and attention in equal measure.

Harnesses usually answer this with **compaction**: when context hits a threshold, summarize the whole history into one paragraph and move on. That's a lossy checkpoint. It answers *"what happened so far?"* — but the exact tool output the model now needs is gone, recoverable only if the summarizer happened to keep it.

**PHOTON** (Fujitsu's hierarchical KV compression) suggests a better answer for agent context: don't checkpoint — *index*.

| | pi native compaction | this extension |
| :--- | :--- | :--- |
| **When** | Threshold/overflow event, all at once | Per LLM call, continuous budget enforcement |
| **What it replaces** | Whole history → one summary paragraph | Per tool result + per old message, budgeted digests |
| **Lost detail** | Gone forever | Stored verbatim in a sidecar store, up to a 64 KiB per-entry cap (oversized entries truncated and flagged) |
| **Recovery** | None | On-demand verbatim retrieval of *captured* content, with explicit completeness labels (`memory_recall(id)`, paginated) |
| **Prefix cache** | Cache miss at each compaction | Digests are deterministic and stable once written; promoting older verbatim messages into digests changes earlier message text and can invalidate a cached suffix |
| **Anti-fabrication** | Summary is prose; agent may quote it as original | Digests carry `id` + "lossy, do not quote" + recall hint; reduces risk, does not guarantee |

The transferable insight from PHOTON: **context = verbatim recent window + lossy digests of old chunks + on-demand verbatim recall of anything digested** — with recall guidance and explicit provenance to reduce fabrication risk (not a guarantee that a model cannot fabricate).

## How

Three moving parts, wired into pi's extension hooks (`context`, `tool_result`, `before_agent_start`, `registerTool`, `registerCommand`):

1. **Capture** (`tool_result` hook) — every completed tool result is appended, verbatim, to an append-only JSONL store under the session directory. Oversized entries are truncated at a hard cap. The session file on disk is never touched — shrinking is a per-call projection.

2. **Projection** (`context` hook) — walking newest → oldest:
   - the most recent `keepRecentTokens` pass through byte-for-byte (PHOTON's local decode window);
   - older tool results beyond `toolContextTokens` become one digest line — marker, store id, tool, input gist, outcome, a few informative lines, recall hint. A result whose original was never captured stays verbatim instead (an unresolvable digest would destroy access to the evidence);
   - older assistant text is reduced to a digest; older **user messages are always kept verbatim** — binding instructions may sit on any line, and no heuristic is trusted with them;
   - everything returns `undefined` when nothing needs changing, so pi keeps its provider prefix cache.

3. **Recall** (`memory_recall` tool) — exact original by digest `id` (paginated for oversized results, with explicit capture/retrieval completeness labels), or bounded case-insensitive substring search restricted to the active session branch, newest first. Plus anti-fabrication rules appended to the system prompt: *digests are lossy; fetch exact values before quoting them.*

Digest extraction is deterministic and salience-aware: error lines and lines with paths/numbers are preferred (PHOTON's salience vector, translated to heuristics).

```
before                                  after projection
─────────────────────────────────────  ─────────────────────────────────────
user    big task description…      →   user    big task description (first line + digest)
asst    I'll run these searches…   →   asst    ⟨photon:digest⟩ assistant — reduced…
toolR   400 lines of grep output…  →   toolR   ⟨photon:digest id=a3f9c2⟩ bash: grep…
toolR   another 300 lines…         →   toolR   ⟨photon:digest id=7b21e0⟩ read: …
user    follow-up question         →   user    follow-up question        ← verbatim
toolR   small fresh result         →   toolR   small fresh result        ← verbatim
```

## Install

Copy this folder to `~/.pi/agent/extensions/photon-memory/` (global) or `<project>/.pi/extensions/` (project-local). `typebox` ships with pi; a plain schema fallback covers bare environments.

Configure via `<project>/.pi/photon-memory.json` (trusted projects only):

```json
{
  "keepRecentTokens": 6000,
  "toolContextTokens": 3000,
  "digestMaxTokens": 60,
  "retrievalChars": 2048,
  "maxStoreEntryBytes": 65536,
  "maxProjectedTokens": null,
  "enabled": true
}
```

Budgets are **targets, not hard caps**: protected content — user instructions (kept verbatim at any age) and uncaptured originals (never digested) — takes precedence. When protection pushes the projected context past `maxProjectedTokens`, `/photon-stats` reports the overflow instead of silently weakening protection.

Check the accounting anytime with `/photon-stats`.

## Engineering

Built on a strict pipeline — requirements → BDD acceptance tests → unit tests → code → integration test:

- Gherkin feature files (`tests/features/`), R1–R19 traced in `docs/REQUIREMENTS.md`
- BDD acceptance, unit, and integration suites run with `node --test` via `npm test` — run them yourself; counts live in the suite, not in badges
- Store reads tolerate malformed lines; input validated at every trust boundary; project config never read from untrusted projects
- The full findings register (v0.2 audit) lives in [`docs/PHOTON_V0.2_AUDIT.md`](docs/PHOTON_V0.2_AUDIT.md)

Deeper background: [`docs/PLAN.md`](docs/PLAN.md) maps every PHOTON finding to its pi mechanism, and notes what was deliberately left out (learned projections, speculative decoding — model-level machinery, not harness policy).

## Status

Phase 1 (MVP, heuristic digests) is done; v0.2 correctness gates (C01–C08 of the plan) are implemented and audited. Live contract smoke tests run the extension inside real pi (`npm run test:live`, `npm run calibrate:live`, opt-in). Planned: cache-aware promotion, recall-behavior tuning, and broader provider matrix. Known limit: token estimation is `chars/4` — measured on one free-tier provider it under-counts real tokens by ~1.3–2.2× on code-like content (budget targets hold ≈0.7× their nominal size), so treat budget knobs as approximations and recalibrate per provider (see `tests/live/calibrate-estimator.mjs`).

## License

BSD 3-Clause — see [LICENSE](LICENSE).

---

## 🍺 Support photon-hierarchical-memory on Ko-fi

In the best open-source tradition, this is the result of scratching my own itch.
I wanted long agentic sessions that don't drown in their own tool output — without losing the exact data the agent needs mid-task, re-summarizing the whole history every few turns, or burning a second pass of LLM tokens on summaries nobody asked for.
So I built this: a small pi extension that keeps what's fresh, digests what's old, and can always fetch the original back.
No grand ambitions of revolutionizing artificial intelligence. No fine-tuning rigs humming in the garage.
Just a hierarchy of digests hooting quietly in the background, so the agent's context window stays clean and its receipts stay verbatim.

<p align="center">
  <a href="https://ko-fi.com/brethel">
  <img
    width="223"
    height="30"
    alt="Support me on Ko-fi"
    src="https://raw.githubusercontent.com/Brethel/bubo-memory/develop/docs/ko-fi-support.svg"
  />
  </a>
</p>

> **Free software. Questionable fuel.**
> This project is free, but the beer, buffalo wings, and LLM tokens that fuel its development aren't.
> If you find it useful, consider buying me a beer, sponsoring a chicken wing, or funding a few thousand tokens of artificial intelligence.
> Every contribution helps turn questionable dietary choices into useful software.
>
> **[https://ko-fi.com/brethel](https://ko-fi.com/brethel)**
