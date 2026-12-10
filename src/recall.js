// memory_recall logic (R5, C02). Read-only over the store; validates input at
// this trust boundary (R9): id/query must be plain strings, query capped.
// Returns { text, meta } — meta carries the completeness contract (audit
// F02/F18): captureComplete reflects store-side truncation at capture time,
// retrievalComplete reflects whether this reply holds everything retrievable.
import { estimateTokens } from "./estimator.js";

const MAX_QUERY_CHARS = 2000;
const DEFAULT_RETRIEVAL_CHARS = 2048;

// Slice one page of content at [offset, offset+limit), never splitting a
// surrogate pair. Concatenating successive pages reproduces the source.
function slicePage(content, offset, limit) {
  let end = Math.min(content.length, offset + limit);
  if (end < content.length && end > offset) {
    const code = content.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1; // lone high surrogate: move to next page
  }
  const text = content.slice(offset, end);
  const nextOffset = end < content.length ? end : null;
  return { text, nextOffset };
}

function idFooter(entry, page, offset) {
  const capture = entry.truncated
    ? "capture incomplete (truncated at capture to maxStoreEntryBytes)"
    : "capture complete";
  const nav =
    page.nextOffset === null
      ? `range ${offset}–${offset + page.text.length} of ${entry.content.length}; end of stored content`
      : `range ${offset}–${offset + page.text.length} of ${entry.content.length}; next page: memory_recall({id:"${entry.id}", offset:${page.nextOffset}})`;
  return `— ${capture}; ${nav}`;
}

export function recall(store, params = {}, { retrievalChars = DEFAULT_RETRIEVAL_CHARS, ancestry } = {}) {
  const { id, query } = params;
  const offset = params.offset ?? 0;
  const limit = params.limit ?? retrievalChars;
  if (id !== undefined && typeof id !== "string") throw new Error("recall: id must be a string");
  if (query !== undefined && typeof query !== "string") throw new Error("recall: query must be a string");
  if (query && query.length > MAX_QUERY_CHARS) throw new Error(`recall: query too long (max ${MAX_QUERY_CHARS} chars)`);
  if (!Number.isInteger(offset) || offset < 0) throw new Error("recall: offset must be a non-negative integer");
  if (!Number.isInteger(limit) || limit < 1) throw new Error("recall: limit must be a positive integer");
  if (!id && !query) throw new Error('recall: provide id or query, e.g. memory_recall({"query":"<text to search>"}) or memory_recall({"id":"<digest id>"})');

  if (id) {
    const entry = store.findById(id);
    if (!entry) {
      return { text: `photon-memory: id "${id}" not in store. Nothing recalled.`, meta: { id, found: false } };
    }
    const page = slicePage(entry.content, offset, limit);
    const header = `photon-memory: exact original for id "${id}" (tool: ${entry.tool}) — verbatim stored text, not a digest:`;
    const text = [header, page.text, idFooter(entry, page, offset)].join("\n");
    return {
      text,
      meta: {
        id,
        found: true,
        verbatim: true,
        captureComplete: !entry.truncated,
        retrievalComplete: page.nextOffset === null,
        offset,
        nextOffset: page.nextOffset,
        storedLength: entry.content.length,
        returnedLength: page.text.length,
        source: "sidecar",
      },
    };
  }

  const hits = store.search(query, { limit: 20, maxChars: limit, ancestry });
  if (hits.length === 0) {
    return { text: `photon-memory: no match for query "${query.slice(0, 80)}".`, meta: { query, found: false, retrievalComplete: true } };
  }
  const blocks = hits.map((e) => {
    const complete = !e.truncated && !e.excerpted && e.content.length <= limit;
    return [
      `— id:"${e.id}" tool:${e.tool}${e.isError ? " [error]" : ""} (${e.excerpted ? "excerpt around first match" : "verbatim"}${complete ? "" : " — recall by id for the full text"}):`,
      e.content,
    ].join("\n");
  });
  const retrievalComplete = hits.length < 20 && hits.every((e) => !e.truncated && !e.excerpted && e.content.length <= limit);
  const text = [
    `photon-memory: matches for "${query.slice(0, 80)}", newest first, verbatim${retrievalComplete ? "" : " (capped)"}`,
    ...blocks,
  ].join("\n\n");
  return {
    text,
    meta: {
      query,
      found: true,
      verbatim: true,
      retrievalComplete,
      hits: hits.length,
      source: "sidecar",
    },
  };
}
