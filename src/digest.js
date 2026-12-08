// Digest generation (R3). Deterministic: identical input → identical output,
// so an already-projected message text never changes between calls
// (prefix-cache safety). Content is extracted only from the given original —
// nothing is invented. All digests are marked lossy with a recall hint.
import { estimateTokens } from "./estimator.js";

const LINE_CHAR_CAP = 200;

// Cap a single line so marker + line fit within the token budget.
function capToBudget(line, budgetTokens, estimator) {
  const maxChars = Math.max(1, (budgetTokens - 1) * 4); // keep 1 token of slack
  return line.length > maxChars ? line.slice(0, maxChars) + "…" : line;
}

const SCORED = /error|fail|exit|denied|not found|traceback|exception/i;
const MEDIUM = /[\\/.]|\d/; // paths and numbers

// Pick the most informative lines first (errors > paths/numbers > others),
// preserving source order within each tier, until the token budget is used.
export function extractBody(content, { maxTokens, estimator = estimateTokens }) {
  const lines = String(content ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => (l.length > LINE_CHAR_CAP ? l.slice(0, LINE_CHAR_CAP) + "…" : l));
  const tiers = [[], [], []];
  for (const line of lines) {
    if (SCORED.test(line)) tiers[0].push(line);
    else if (MEDIUM.test(line)) tiers[1].push(line);
    else tiers[2].push(line);
  }
  const chosen = [];
  let used = 0;
  for (const tier of tiers) {
    for (const line of tier) {
      const cost = estimator(line) + 1; // +1 for the newline we will join with
      if (used + cost > maxTokens) continue;
      chosen.push(line);
      used += cost;
    }
  }
  return chosen;
}

// Compact, single-line representation of the tool input.
export function gistInput(input) {
  if (input && typeof input === "object") {
    const command = input.command ?? input.path ?? input.pattern ?? input.query;
    if (typeof command === "string") {
      return command.length > 80 ? command.slice(0, 80) + "…" : command;
    }
  }
  let s;
  try {
    s = JSON.stringify(input ?? {});
  } catch {
    s = String(input);
  }
  return s.length > 80 ? s.slice(0, 80) + "…" : s;
}

// opts: { id, tool, inputGist, outcome, body, maxTokens, estimator, inStore }
// id === null → no store entry exists (inline digest, R3 "never invented").
export function digestToolResult({
  id,
  tool,
  inputGist,
  outcome,
  body,
  maxTokens,
  estimator = estimateTokens,
  inStore = true,
}) {
  const marker = id ? `⟨photon:digest id=${id}⟩` : "⟨photon:digest⟩";
  const header = `${marker} ${tool}: ${inputGist} — ${outcome}`;
  const bodyLines = extractBody(body, { maxTokens, estimator });
  const storeNote =
    id && inStore
      ? `Full original: memory_recall({id:"${id}"}) — digest is lossy, do not quote as the original.`
      : "Original not in store — digest is lossy, do not quote as the original.";
  return [header, ...bodyLines.map((l) => `  ${l}`), storeNote].join("\n");
}

// User messages keep their first line verbatim (R4); the rest is marked digested.
const USER_MARKER = "⟨photon:digest⟩ older user message — remaining detail reduced (lossy, not the full original).";

export function digestUserMessage(text, { maxTokens, estimator = estimateTokens }) {
  const lines = String(text ?? "").split("\n");
  const headBudget = Math.max(0, maxTokens - estimator(USER_MARKER));
  const first = capToBudget(lines[0] ?? "", headBudget, estimator);
  const rest = lines.slice(1).join("\n");
  const kept = extractBody(rest, { maxTokens: Math.max(0, maxTokens - estimator(first) - estimator(USER_MARKER)), estimator });
  return [first, USER_MARKER, ...kept.map((l) => `  ${l}`)].join("\n");
}

// Assistant message digest: first line + informative lines, marked lossy.
export function digestAssistantMessage(text, { maxTokens, estimator = estimateTokens }) {
  const prefix = "⟨photon:digest⟩ assistant — reduced (lossy, not the full original): ";
  const lines = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const headBudget = Math.max(0, maxTokens - estimator(prefix));
  const head = lines[0] ? capToBudget(lines[0], headBudget, estimator) : "(no text)";
  const rest = lines.slice(1).join("\n");
  const kept = extractBody(rest, { maxTokens: Math.max(0, maxTokens - estimator(head) - estimator(prefix)), estimator });
  return [`${prefix}${head}`, ...kept.map((l) => `  ${l}`)].join("\n");
}
