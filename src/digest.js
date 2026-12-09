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

// Compact, single-line representation of the tool input (generic fallback).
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

// E03: tool-family-aware digest gist. Deterministic, bounded, and derived
// only from captured input/details — missing metadata is omitted, never
// invented (verified against pi 1.8.0 tool schemas).
const FAMILY = {
  bash: "shell",
  powershell: "shell",
  read: "read",
  grep: "search",
  find: "search",
  ls: "ls",
  edit: "mutate",
  write: "mutate",
};

function cap(s) {
  return s.length > 80 ? s.slice(0, 80) + "…" : s;
}

export function toolGist(tool, input = {}, details = null) {
  const family = FAMILY[tool] ?? "generic";
  if (family === "shell" && typeof input.command === "string") {
    const flags = [];
    if (details?.truncation) flags.push("output truncated");
    if (details?.fullOutputPath) flags.push("full output saved");
    return cap(input.command) + (flags.length ? ` [${flags.join(", ")}]` : "");
  }
  if (family === "read" && typeof input.path === "string") {
    const range = input.offset != null || input.limit != null ? ` (offset ${input.offset ?? 0}, limit ${input.limit ?? "?"})` : "";
    const trunc = details?.truncation ? " [content truncated]" : "";
    return cap(`${input.path}${range}`) + trunc;
  }
  if (family === "search" && typeof input.pattern === "string") {
    return cap(`/${input.pattern}/ in ${input.path ?? "."}`);
  }
  if (family === "ls" && typeof input.path === "string") {
    return cap(`ls ${input.path}`);
  }
  if (family === "mutate" && typeof input.path === "string") {
    return cap(`${tool} ${input.path}`);
  }
  return gistInput(input);
}

// opts: { id, tool, inputGist, outcome, body, maxTokens, estimator }
// id is always a resolvable store id: projection never digests uncaptured
// originals (R13), so an unresolvable digest cannot be emitted.
export function digestToolResult({
  id,
  tool,
  inputGist,
  outcome,
  body,
  maxTokens,
  estimator = estimateTokens,
}) {
  const marker = `⟨photon:digest id=${id}⟩`;
  const header = `${marker} ${tool}: ${inputGist} — ${outcome}`;
  const bodyLines = extractBody(body, { maxTokens, estimator });
  const storeNote = `Full original: memory_recall({id:"${id}"}) — digest is lossy, do not quote as the original.`;
  return [header, ...bodyLines.map((l) => `  ${l}`), storeNote].join("\n");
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
