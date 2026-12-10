// Append-only JSONL store for verbatim tool results (R1, R9).
// One file per session, inside the session directory. Writes are size-capped.
import { mkdirSync, appendFileSync, readFileSync, existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";

const DEFAULT_MAX_ENTRY_BYTES = 65536;
const ID_BYTES = 3; // 6 hex chars, matches digest marker examples

function newId() {
  return randomBytes(ID_BYTES).toString("hex");
}

export function createStore({ filePath, maxEntryBytes = DEFAULT_MAX_ENTRY_BYTES }) {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("createStore: filePath is required");
  }
  // R13: restrictive permissions where the platform honors them.
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });

  // Parsed-line cache keyed by (mtime, size). This process is the only
  // writer (append updates the signature), but external edits to the file
  // change its signature and trigger a re-parse. Avoids the O(n²)
  // re-read-per-lookup of the original implementation (audit F20).
  let cache = null;
  let cacheSig = "";
  function readAll() {
    let sig;
    try {
      const st = statSync(filePath);
      sig = `${st.mtimeMs}:${st.size}`;
    } catch {
      sig = ""; // missing file
    }
    if (cache && sig === cacheSig) return cache;
    if (sig === "") {
      cache = [];
      cacheSig = "";
      return cache;
    }
    const lines = readFileSync(filePath, "utf8").split("\n");
    const entries = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line));
      } catch {
        // malformed line (partial write): skip, never crash reads (R9)
      }
    }
    cache = entries;
    cacheSig = sig;
    return entries;
  }

  return {
    filePath,

    // Appends verbatim content; truncates at maxEntryBytes with a flag.
    // Returns the stored entry. Validates input at this trust boundary.
    // leafId records the branch tip at capture time (R14, audit F04/C04).
    append(entry) {
      if (entry === null || typeof entry !== "object") {
        throw new Error("store.append: entry must be an object");
      }
      const { toolCallId, tool, input, content, isError = false, leafId = null, details = null } = entry;
      if (!toolCallId) throw new Error("store.append: entry toolCallId is required");
      if (!tool) throw new Error("store.append: entry tool is required");
      if (typeof content !== "string") throw new Error("store.append: entry content must be a string");
      // E03: tool details (exit/truncation metadata) — small structured JSON.
      let storedDetails = null;
      if (details && typeof details === "object") {
        try {
          storedDetails = JSON.stringify(details).slice(0, 2048);
        } catch {
          storedDetails = null;
        }
      }
      let stored = content;
      let truncated = false;
      if (Buffer.byteLength(stored, "utf8") > maxEntryBytes) {
        stored = Buffer.from(stored, "utf8").subarray(0, maxEntryBytes).toString("utf8");
        truncated = true;
      }
      const record = {
        id: newId(),
        ts: Date.now(),
        toolCallId,
        tool,
        input: input ?? {},
        content: stored,
        isError: Boolean(isError),
        truncated,
        leafId: leafId ?? null,
        details: storedDetails,
      };
      // mode applies at file creation; 0o600 & ~umask stays owner-only
      appendFileSync(filePath, JSON.stringify(record) + "\n", { encoding: "utf8", mode: 0o600 });
      return record;
    },

    count() {
      return readAll().length;
    },

    all() {
      return readAll();
    },

    findById(id) {
      return readAll().find((e) => e.id === id) ?? null;
    },

    findByToolCallId(toolCallId) {
      // newest match wins (parallel duplicate ids are not expected but safe)
      const all = readAll();
      for (let i = all.length - 1; i >= 0; i--) {
        if (all[i].toolCallId === toolCallId) return all[i];
      }
      return null;
    },

    // Literal substring search, case-insensitive, newest first.
    // query is treated as plain text only (R9): no regex, no path handling.
    // ancestry: optional Set of entry ids on the active branch. Records with a
    // leafId outside it are from abandoned branches and are excluded (R14);
    // legacy records without leafId are always included.
    // Oversized hits are excerpted AROUND THE FIRST MATCH, not head-capped:
    // a needle at line 150 of a 10k-char entry must be findable via search
    // (E02 behavioral finding: head-caps hide the needle).
    search(query, { limit = 20, maxChars = Infinity, ancestry } = {}) {
      if (typeof query !== "string" || query.length === 0) return [];
      const needle = query.toLowerCase();
      const hits = [];
      const all = readAll();
      for (let i = all.length - 1; i >= 0 && hits.length < limit; i--) {
        const e = all[i];
        if (e.leafId && ancestry && !ancestry.has(e.leafId)) continue;
        if (e.content.toLowerCase().includes(needle)) {
          if (maxChars < Infinity && e.content.length > maxChars) {
            const at = e.content.toLowerCase().indexOf(needle);
            const start = Math.max(0, at - Math.floor(maxChars / 4));
            const excerpt =
              (start > 0 ? "…" : "") +
              e.content.slice(start, start + maxChars) +
              (start + maxChars < e.content.length ? "…" : "");
            hits.push({ ...e, content: excerpt, excerpted: true });
          } else {
            hits.push(e);
          }
        }
      }
      return hits;
    },
  };
}
