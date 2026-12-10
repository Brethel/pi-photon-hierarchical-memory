// Context projection (R2–R4). Walks messages newest→oldest, keeps a verbatim
// window, digests older tool results and message text. Never adds, removes,
// reorders, or merges messages. Input is never mutated.
import { digestToolResult, digestAssistantMessage, toolGist } from "./digest.js";
import { estimateTokens } from "./estimator.js";

// Zone computation: verbatim window = newest messages whose total estimated
// tokens fit keepRecentTokens (the message that pushes over budget is the
// first digest-zone message).
function safeParse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function computeZones(messages, { estimator = estimateTokens, config }) {
  let acc = 0;
  let verbatimStart = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    const cost = estimator(messages[i].text);
    if (acc + cost > config.keepRecentTokens) break;
    acc += cost;
    verbatimStart = i;
  }
  return { verbatimStart, digestStart: 0, digestEnd: verbatimStart };
}

export function projectMessages(messages, { estimator = estimateTokens, config, lookup }) {
  const zones = computeZones(messages, { estimator, config });
  const out = messages.map((m) => ({ ...m }));
  const tokensBefore = out.reduce((n, m) => n + estimator(m.text), 0);
  const stats = {
    tokensBefore,
    tokensAfter: 0,
    savedTokens: 0,
    verbatimStart: zones.verbatimStart,
    digestedToolResults: 0,
    digestedMessages: 0,
    changed: false,
  };
  if (zones.verbatimStart === 0) {
    stats.tokensAfter = tokensBefore;
    stats.protectedTokens = 0;
    stats.overflow = config.maxProjectedTokens != null && stats.tokensAfter > config.maxProjectedTokens;
    return { messages: out, stats };
  }

  // E06: promotion hysteresis — digest-zone messages newer than the batch
  // boundary are held verbatim; the boundary is anchored to absolute index
  // multiples of `promotionHoldMessages`, so promotions happen in true batches
  // (a per-turn boundary would degenerate to batches of one). Any digest text
  // change invalidates the provider's cached suffix at that message; batching
  // amortizes the invalidation. Off by default (measure first).
  const hold = config.promotionHysteresis ? Math.max(0, config.promotionHoldMessages) : 0;
  const holdFrom = hold > 0 ? Math.max(0, Math.floor((zones.verbatimStart - hold) / hold) * hold) : zones.verbatimStart;

  // Older tool results (newest-first within digest zone) share a verbatim
  // budget of toolContextTokens; beyond it they are digested. A result whose
  // original is NOT in the store is never digested (R13, audit F06/C06): a
  // digest would be unresolvable, destroying later access to the evidence.
  // Fail-safe beats token savings.
  let toolBudget = config.toolContextTokens;
  for (let i = zones.verbatimStart - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== "toolResult") continue;
    if (config.promotionHysteresis && i >= holdFrom) continue; // held for batch promotion
    const cost = estimator(m.text);
    if (toolBudget >= cost) {
      toolBudget -= cost;
      continue;
    }
    const entry = lookup ? lookup(m.toolCallId) : null;
    if (!entry) continue; // keep verbatim: original unrecoverable if digested
    m.text = digestToolResult({
      id: entry.id,
      tool: m.toolName ?? "tool",
      inputGist: toolGist(m.toolName ?? entry.tool, entry.input ?? {}, entry.details ? safeParse(entry.details) : null),
      outcome: m.isError ? "error" : "ok",
      body: entry.content,
      maxTokens: config.digestMaxTokens,
      estimator,
    });
    stats.digestedToolResults++;
    stats.changed = true;
  }

  // Older assistant messages become digest lines. User messages are never
  // digested (R11, audit F01/C01): binding instructions may sit anywhere in
  // them, and no salience heuristic can be trusted to keep them. Correctness
  // over token count (invariant 8). Tool-call messages keep their metadata.
  for (let i = 0; i < zones.verbatimStart; i++) {
    const m = out[i];
    if (m.role === "toolResult" || m.role === "user") continue;
    if (config.promotionHysteresis && i >= holdFrom) continue; // held for batch promotion
    // already an L2 manifest — never re-digest (idempotent projection, R16)
    if (typeof m.text === "string" && m.text.startsWith("⟨photon:manifest")) continue;
    m.text = digestAssistantMessage(m.text, { maxTokens: config.digestMaxTokens, estimator });
    stats.digestedMessages++;
    stats.changed = true;
  }

  stats.tokensAfter = out.reduce((n, m) => n + estimator(m.text), 0);
  stats.savedTokens = Math.max(0, tokensBefore - stats.tokensAfter);
  // R15 (C07): protected content (user instructions, uncaptured originals)
  // is kept verbatim even outside the window; report its weight and any
  // overflow against the optional maxProjectedTokens target. No silent
  // weakening, no claimed hard cap.
  stats.protectedTokens = 0;
  for (let i = 0; i < zones.verbatimStart; i++) {
    if (messages[i].role === "user") stats.protectedTokens += estimator(messages[i].text);
  }
  stats.overflow = config.maxProjectedTokens != null && stats.tokensAfter > config.maxProjectedTokens;
  return { messages: out, stats };
}
