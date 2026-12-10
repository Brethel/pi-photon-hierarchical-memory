// pi.dev extension entry. Wiring only — logic lives in imported modules.
// Events used: tool_result (capture, R1), context (projection, R2–R4),
// before_agent_start (anti-fabrication rules, R6), session_start (config,
// R7), registerCommand photon-stats (R8), registerTool memory_recall (R5).
import { existsSync, readFileSync } from "node:fs";
import { join, basename, resolve, dirname } from "node:path";
// typebox ships with pi; absent in bare test environments → plain fallback schema.
// shortcut: fallback schema skips typebox validation, upgrade by installing typebox.
let Type = null;
try {
  Type = (await import("typebox")).Type;
} catch {
  Type = null;
}
import { loadConfig, DEFAULT_CONFIG } from "./config.js";
import { estimateTokens } from "./estimator.js";
import { createStore } from "./store.js";
import { recall } from "./recall.js";
import { projectMessages } from "./project.js";
import { toView, applyViewsKept } from "./adapter.js";
import { l2Collapse } from "./l2.js";
import { gistInput } from "./digest.js";

const RULES = [
  "## photon-memory rules",
  "Older tool outputs may appear as ⟨photon:digest …⟩ markers. A digest is lossy, not the original.",
  "To use exact values (paths, diffs, numbers, error text) from a digested result, call memory_recall first.",
  "Never quote a digest as if you had seen the full original.",
].join("\n");

// E02 cue candidate: one extra rule nudging recall before answering exact-value
// questions about older output. Off by default — enable only if the behavioral
// experiment shows it improves required recall without recall spam.
const NUDGE_RULE =
  "When a question asks for an exact value that may come from older, digested output, call memory_recall first (id from the digest marker, or query search) before answering.";

export default function photonHierarchicalMemory(pi) {
  let config = { ...DEFAULT_CONFIG };
  let store = null;
  let lastStats = null;
  let totalSaved = 0;
  // E01: lifecycle counters, reset per session. No raw tool content is kept.
  let counters = freshCounters();

  function freshCounters() {
    return {
      captures: 0,
      captureFailures: 0,
      truncatedCaptures: 0,
      projections: 0,
      projectionFailures: 0,
      recallCalls: 0,
      recallMisses: 0,
      recallBytes: 0,
    };
  }

  // Follow the parentSession chain to the session root (audit F06 follow-up,
  // found live in E07a: pi --continue/--fork creates a new session file, and
  // keying the store on the file basename orphaned the archive on resume).
  function rootSessionFile(ctx) {
    let p = ctx.sessionManager.getSessionFile();
    for (let i = 0; i < 16 && p; i++) {
      try {
        const header = JSON.parse(readFileSync(p, "utf8").split("\n", 1)[0]);
        if (!header.parentSession) break;
        p = resolve(header.parentSession);
      } catch {
        break; // unreadable header: use what we have
      }
    }
    return p;
  }

  // Returns the store, or null for ephemeral sessions (no session file on
  // disk → nothing to key capture on; audit F17).
  function ensureStore(ctx) {
    if (store) return store;
    const sessionFile = rootSessionFile(ctx);
    if (!sessionFile) return null;
    const sessionDir = dirname(sessionFile); // root's dir: store follows the root
    const sessionId = basename(sessionFile).replace(/\.jsonl$/, "");
    store = createStore({
      filePath: join(sessionDir, "photon-memory", `${sessionId}.jsonl`),
      maxEntryBytes: config.maxStoreEntryBytes,
    });
    return store;
  }

  pi.on("session_start", (_event, ctx) => {
    const projectPath = join(ctx.cwd, ".pi", "photon-memory.json");
    const { config: loaded, errors } = loadConfig({
      projectPath: existsSync(projectPath) ? projectPath : undefined,
      projectTrusted: ctx.isProjectTrusted(),
    });
    for (const e of errors) ctx.ui.notify?.(`photon-memory: ${e}`, "error");
    config = loaded;
    store = null; // re-resolve per session
    counters = freshCounters();
  });

  // R1: capture verbatim, return undefined (no in-context change here).
  // Photon's own memory_recall results are never re-captured (R10, audit F05):
  // they duplicate the original record and would grow the archive per recall.
  // R13: capture failures fail open — warn once, never crash, tool result
  // stays in context (and, unrecorded, projection will keep it verbatim).
  pi.on("tool_result", (event, ctx) => {
    if (!config.enabled) return undefined;
    if (event.toolName === "memory_recall") return undefined;
    try {
      const s = ensureStore(ctx);
      if (!s) return undefined;
      const text = (event.content ?? [])
        .filter((p) => p && p.type === "text")
        .map((p) => p.text)
        .join("\n");
      const record = s.append({
        toolCallId: event.toolCallId,
        tool: event.toolName,
        input: event.input,
        content: text,
        isError: event.isError,
        // E03: structured tool details (truncation flags etc.) for digests
        details: event.details ?? null,
        // R14: branch tip at capture time, for active-ancestry search filtering
        leafId: ctx.sessionManager.getLeafId?.() ?? null,
      });
      counters.captures++;
      if (record.truncated) counters.truncatedCaptures++;
    } catch (err) {
      counters.captureFailures++;
      ctx.ui.notify?.(`photon-memory: capture failed, original stays in context: ${err.message}`, "error");
    }
    return undefined;
  });

  // R2–R4: per-LLM-call projection. Non-destructive; unchanged context
  // returns undefined so pi keeps its cached prefix.
  // R13: projection failures fail open — pi receives the unmodified context.
  pi.on("context", (event, ctx) => {
    if (!config.enabled) return undefined;
    try {
      const s = ensureStore(ctx);
      if (!s) return undefined;
      const { views, piMessages } = toView(event.messages);
      // project over the view shape (same length/order), then write digests back
      const { messages: projected, stats } = projectMessages(views, {
        estimator: estimateTokens,
        config,
        lookup: (toolCallId) => (toolCallId ? s.findByToolCallId(toolCallId) : null),
      });
      // R16/E05: collapse old digests into bounded manifests (may drop messages)
      const l2 = config.l2 ? l2Collapse(projected, config) : null;
      const keptIndices = l2 ? l2.keptIndices : projected.map((_, i) => i);
      if (!stats.changed && !(l2 && l2.l2Changed)) return undefined;
      applyViewsKept(piMessages, projected, keptIndices);
      totalSaved += stats.savedTokens;
      counters.projections++;
      lastStats = {
        ...stats,
        storeEntries: s.count(),
        l2Manifests: l2 ? l2.manifests : 0,
        l2Collapsed: l2 ? l2.collapsed : 0,
        projectedMessages: keptIndices.length,
      };
      return { messages: keptIndices.map((i) => piMessages[i]) };
    } catch (err) {
      counters.projectionFailures++;
      ctx.ui.notify?.(`photon-memory: projection failed, context left unmodified: ${err.message}`, "error");
      return undefined;
    }
  });

  // R6: anti-fabrication rules appended once per run.
  pi.on("before_agent_start", (event) => {
    if (!config.enabled) return undefined;
    const rules = config.recallNudge ? `${RULES}\n${NUDGE_RULE}` : RULES;
    if (event.systemPrompt.includes(rules)) return undefined; // idempotent
    return { systemPrompt: `${event.systemPrompt}\n\n${rules}` };
  });

  // R17: cooperate with native compaction — never cancel or replace it;
  // announce that the archive and its query-recall route survive compaction.
  // Compaction summaries are not tool results, so they are never captured.
  pi.on("session_compact", (_event, ctx) => {
    if (!config.enabled) return undefined;
    try {
      const s = ensureStore(ctx);
      const entries = s ? s.count() : 0;
      ctx.ui.notify?.(
        `photon-memory: native compaction done. Photon archive retained (${entries} entries) — archived originals stay reachable via memory_recall({query}).`,
        "info"
      );
    } catch {
      // notification is best-effort; compaction outcome is untouched
    }
    return undefined;
  });

  // R5: recall tool.
  pi.registerTool({
    name: "memory_recall",
    label: "Memory Recall",
    description:
      "Fetch verbatim original content of a digested tool result. Use id from a ⟨photon:digest id=…⟩ marker, or query for substring search. Large results are paginated: follow nextOffset from the reply footer.",
    promptSnippet: "Retrieve exact stored tool output by id or substring query",
    promptGuidelines: [
      "Use memory_recall when you need exact values from a ⟨photon:digest⟩ marker; never quote the digest as the original.",
    ],
    parameters: Type
      ? Type.Object(
          {
            id: Type.Optional(Type.String({ description: "Store id from a digest marker" })),
            query: Type.Optional(Type.String({ description: "Literal substring to search the store" })),
            offset: Type.Optional(Type.Integer({ description: "Start position for id recall (pagination)" })),
            limit: Type.Optional(Type.Integer({ description: "Max chars to return per page" })),
          },
          { minProperties: 1 } // schema-level: an empty call is rejected before execute
        )
      : { type: "object", properties: {} }, // schema enforced in execute() either way
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const s = ensureStore(ctx);
      if (!s) return { content: [{ type: "text", text: "photon-memory: ephemeral session — nothing captured." }] };
      // R14: restrict query search to the active branch ancestry; explicit id
      // lookup stays available (opt-in, may cross branches).
      let ancestry;
      try {
        const branch = ctx.sessionManager.getBranch?.();
        ancestry = new Set(branch ? branch.map((e) => e.id) : []);
        const leafId = ctx.sessionManager.getLeafId?.();
        if (leafId) ancestry.add(leafId);
      } catch {
        ancestry = undefined; // no traversal available → unfiltered (legacy)
      }
      const { text, meta } = recall(s, params, { retrievalChars: config.retrievalChars, ancestry });
      counters.recallCalls++;
      if (!meta.found) counters.recallMisses++;
      counters.recallBytes += text.length;
      // meta carries the C02 completeness contract (captureComplete, retrievalComplete, pagination)
      return { content: [{ type: "text", text }], details: { ...meta, store: s.filePath } };
    },
  });

  // R8 + E01: stats command, text or machine-readable (`/photon-stats json`).
  pi.registerCommand("photon-stats", {
    description: "photon-memory context accounting (pass 'json' for machine-readable output)",
    handler: async (args, ctx) => {
      const usage = ctx.getContextUsage();
      let archiveBytes = null;
      try {
        archiveBytes = store ? (await import("node:fs")).statSync(store.filePath).size : null;
      } catch {
        archiveBytes = null; // store not created yet
      }
      const report = {
        contextTokensLastUsage: usage?.tokens ?? null,
        lastProjection: lastStats,
        savedTokensCumulative: totalSaved,
        counters,
        archiveBytes,
        budgets: {
          keepRecentTokens: config.keepRecentTokens,
          toolContextTokens: config.toolContextTokens,
          maxProjectedTokens: config.maxProjectedTokens,
        },
      };
      if ((args ?? "").trim().toLowerCase() === "json") {
        const json = JSON.stringify(report, null, 2);
        ctx.ui.notify?.("photon-memory stats (json)", "info");
        return json;
      }
      const lines = [
        "photon-memory stats",
        `context tokens (last usage): ${usage?.tokens ?? "n/a"}`,
        lastStats
          ? [
              `tokensBefore: ${lastStats.tokensBefore}`,
              `tokensAfter: ${lastStats.tokensAfter}`,
              `savedTokens (cumulative): ${totalSaved}`,
              `digested tool results: ${lastStats.digestedToolResults}`,
              `digested messages: ${lastStats.digestedMessages}`,
              `verbatim window starts at message: ${lastStats.verbatimStart}`,
              `store entries: ${lastStats.storeEntries}`,
              // R15: budgets are targets; protection can push the projection
              // over them, which is reported here rather than silently weakened.
              `protected verbatim content: ${lastStats.protectedTokens} tokens (user instructions, uncaptured originals)`,
              ...(lastStats.overflow
                ? [`OVERFLOW: projected context exceeds maxProjectedTokens (${config.maxProjectedTokens}) — protected content kept verbatim; no silent weakening`]
                : []),
              `captures: ${counters.captures} (${counters.truncatedCaptures} truncated, ${counters.captureFailures} failed)`,
              `recalls: ${counters.recallCalls} calls (${counters.recallMisses} miss), ${counters.recallBytes} chars returned`,
              `archive bytes: ${archiveBytes ?? "n/a"}`,
            ].join("\n")
          : "no projection yet this session",
      ];
      ctx.ui.notify?.(lines.join("\n"), "info");
      return lines.join("\n");
    },
  });
}
