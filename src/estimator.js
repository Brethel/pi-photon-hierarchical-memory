// Token estimator. ~4 chars per token; minimum 1 so empty text still counts.
export function estimateTokens(text) {
  return Math.max(1, Math.ceil((text ?? "").length / 4));
}
