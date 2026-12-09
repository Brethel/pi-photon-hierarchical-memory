// L2 chunk manifests (R16, E05). Collapses spans of already-L1-digested
// messages into bounded manifests. Never touches verbatim originals, user
// messages, or uncaptured tool results. Chunk membership is anchored to
// absolute message index, so manifests are deterministic and stable as
// history appends (prefix-cache friendly within a manifest's lifetime).
//
// Dropped messages are removed from the projected list — pi's `context`
// hook supports filtering (docs/extensions.md), and assistant tool-call
// groups are only ever dropped whole, so pairing is never orphaned.

const DIGEST_MARK = "⟨photon:digest";
const ID_RE = /id=([0-9a-f]+)/g;

// Split a view list into collapsible groups: an assistant message plus the
// tool results answering its calls form one group; everything else is its
// own group. A group is droppable only when EVERY member is an L1 digest.
function splitGroups(views) {
  const groups = [];
  let i = 0;
  while (i < views.length) {
    const v = views[i];
    if (v.role === "assistant" && Array.isArray(v.toolCallIds) && v.toolCallIds.length > 0) {
      const members = [i];
      const ids = new Set(v.toolCallIds);
      let j = i + 1;
      while (j < views.length && views[j].role === "toolResult" && ids.has(views[j].toolCallId)) {
        members.push(j);
        j++;
      }
      groups.push({ members, start: i });
      i = j;
    } else {
      groups.push({ members: [i], start: i });
      i++;
    }
  }
  return groups;
}

function isDigest(v) {
  return typeof v.text === "string" && v.text.startsWith(DIGEST_MARK);
}

function manifestText(views, groups, groupRefs) {
  const roles = {};
  let toolResults = 0;
  let errors = 0;
  const ids = [];
  for (const gi of groupRefs) {
    for (const ix of groups[gi].members) {
      const v = views[ix];
      roles[v.role] = (roles[v.role] ?? 0) + 1;
      if (v.role === "toolResult") toolResults++;
      if (v.isError) errors++;
      ID_RE.lastIndex = 0;
      const m = (v.text ?? "").match(ID_RE);
      if (m) for (const full of m) ids.push(full.slice(3));
    }
  }
  const hist = Object.entries(roles)
    .sort()
    .map(([r, c]) => `${r}×${c}`)
    .join(", ");
  const shown = ids.slice(-8);
  const more = ids.length - shown.length;
  const tail =
    more > 0
      ? ` (+${more} older — search memory_recall({query}) for the rest)`
      : "";
  return `⟨photon:manifest⟩ earlier messages (${hist}): ${toolResults} tool results, ${errors} errors; ids: ${
    shown.join(" ") || "(none)"
  }${tail}. Digests are lossy — recall exact values before quoting them.`;
}

// Returns { keptIndices, manifests, collapsed, l2Changed }.
// Mutates views: the anchor (first member) of each manifest chunk gets the
// manifest text; dropped members keep their slots in `views` but are
// excluded from keptIndices.
export function l2Collapse(views, config) {
  if (!config.l2) {
    return { keptIndices: views.map((_, i) => i), manifests: 0, collapsed: 0, l2Changed: false };
  }
  const size = config.l2ChunkMessages;
  const maxManifests = config.l2MaxManifests;
  const groups = splitGroups(views);
  const droppable = groups.map((g) => g.members.every((ix) => isDigest(views[ix])));

  // chunk index is anchored to the absolute assistant-group start index
  const byChunk = new Map();
  groups.forEach((g, gi) => {
    if (!droppable[gi]) return;
    const ci = Math.floor(g.start / size);
    if (!byChunk.has(ci)) byChunk.set(ci, []);
    byChunk.get(ci).push(gi);
  });

  const chunkIdxs = [...byChunk.keys()].sort((a, b) => a - b);
  const manifestChunks = chunkIdxs.slice(-maxManifests);
  const collapsedChunks = chunkIdxs.slice(0, Math.max(0, chunkIdxs.length - maxManifests));

  const kept = views.map(() => true);
  let collapsed = 0;

  if (collapsedChunks.length > 0) {
    let msgs = 0;
    let toolResults = 0;
    let errors = 0;
    for (const ci of collapsedChunks) {
      for (const gi of byChunk.get(ci)) {
        msgs++;
        for (const ix of groups[gi].members) {
          if (views[ix].role === "toolResult") toolResults++;
          if (views[ix].isError) errors++;
        }
      }
    }
    const anchorGi = byChunk.get(collapsedChunks[0])[0];
    const anchorIx = groups[anchorGi].members[0];
    // stable navigation anchor: first and last store id of the collapsed range
    const collapsedIds = [];
    for (const ci of collapsedChunks) {
      for (const gi of byChunk.get(ci)) {
        for (const ix of groups[gi].members) {
          ID_RE.lastIndex = 0;
          const m = (views[ix].text ?? "").match(ID_RE);
          if (m) collapsedIds.push(m[0].slice(3));
        }
      }
    }
    const idRange = collapsedIds.length ? ` ids ${collapsedIds[0]}…${collapsedIds[collapsedIds.length - 1]};` : "";
    views[anchorIx].text =
      `⟨photon:manifest⟩ ${msgs} earlier exchanges collapsed (${toolResults} tool results, ${errors} errors);${idRange} ` +
      `search memory_recall({query}) for exact archived content.`;
    for (const ci of collapsedChunks) {
      for (const gi of byChunk.get(ci)) {
        for (const ix of groups[gi].members) if (ix !== anchorIx) kept[ix] = false;
      }
    }
    collapsed = collapsedChunks.length;
  }

  for (const ci of manifestChunks) {
    const gs = byChunk.get(ci);
    const anchorIx = groups[gs[0]].members[0];
    views[anchorIx].text = manifestText(views, groups, gs);
    for (const gi of gs) {
      for (const ix of groups[gi].members) if (ix !== anchorIx) kept[ix] = false;
    }
  }

  const keptIndices = [];
  for (let i = 0; i < kept.length; i++) if (kept[i]) keptIndices.push(i);
  return {
    keptIndices,
    manifests: manifestChunks.length,
    collapsed,
    l2Changed: keptIndices.length < views.length,
  };
}
