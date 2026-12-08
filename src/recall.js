// memory_recall logic (R5). Read-only over the store; validates input at
// this trust boundary (R9): id/query must be plain strings, query capped.
import { estimateTokens } from "./estimator.js";

const MAX_QUERY_CHARS = 2000;
const DEFAULT_RETRIEVAL_CHARS = 2048;

export function recall(store, params = {}, { retrievalChars = DEFAULT_RETRIEVAL_CHARS } = {}) {
  const { id, query } = params;
  if (id !== undefined && typeof id !== "string") throw new Error("recall: id must be a string");
  if (query !== undefined && typeof query !== "string") throw new Error("recall: query must be a string");
  if (query && query.length > MAX_QUERY_CHARS) throw new Error(`recall: query too long (max ${MAX_QUERY_CHARS} chars)`);
  if (!id && !query) throw new Error("recall: provide id or query");

  if (id) {
    const entry = store.findById(id);
    if (!entry) return `photon-memory: id "${id}" not in store. Nothing recalled.`;
    return [
      `photon-memory: exact original for id "${id}" (tool: ${entry.tool}) — verbatim, not a digest:`,
      entry.content,
    ].join("\n");
  }

  const hits = store.search(query, { limit: 20, maxChars: retrievalChars });
  if (hits.length === 0) return `photon-memory: no match for query "${query.slice(0, 80)}".`;

  const blocks = hits.map((e) => [
    `— id:"${e.id}" tool:${e.tool}${e.isError ? " [error]" : ""} (verbatim):`,
    e.content,
  ]);
  return [`photon-memory: matches for "${query.slice(0, 80)}", newest first, verbatim:`, ...blocks].join("\n\n");
}
