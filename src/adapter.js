// Adapter: pi message objects ↔ projection view. View is the minimal shape
// projectMessages works on; applyViews writes changed text back into the
// original deep-copied message objects (identity preserved, R4).
export function toView(piMessages) {
  const views = piMessages.map((m) => {
    const textParts = Array.isArray(m.content)
      ? m.content.filter((p) => p && p.type === "text")
      : [];
    const role = m.role;
    return {
      role,
      text: textParts.map((p) => p.text).join("\n"),
      toolName: m.toolName,
      toolCallId: m.toolCallId,
      // real pi assistant messages carry tool calls as content blocks
      // (type "toolCall", field id); the top-level toolCallIds field is the
      // mock/legacy shape. Pairing (L2 groups) depends on this being right.
      toolCallIds:
        Array.isArray(m.content) && m.content.some((p) => p?.type === "toolCall")
          ? m.content.filter((p) => p?.type === "toolCall").map((p) => p.id)
          : m.toolCallIds,
      isError: Boolean(m.isError),
    };
  });
  return { views, piMessages };
}

export function applyViews(piMessages, views) {
  applyViewsKept(piMessages, views, views.map((_, i) => i));
}

// Write projected view text back into the original message objects, only for
// the views that survive L2 collapse (keptIndices are original positions).
export function applyViewsKept(piMessages, views, keptIndices) {
  for (const i of keptIndices) {
    const m = piMessages[i];
    const view = views[i];
    if (!view) continue;
    if (!Array.isArray(m.content)) continue;
    const textParts = m.content.filter((p) => p && p.type === "text");
    if (textParts.length === 0) continue;
    if (textParts[0].text === view.text) continue; // unchanged, keep cache
    textParts[0].text = view.text;
    for (const p of textParts.slice(1)) p.text = ""; // collapse extras
  }
}
