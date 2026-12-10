// Token estimator. ~4 chars per token; minimum 1 so empty text still counts.
// Measured against a real provider (E04, tests/live/calibrate-estimator.mjs):
// on mixed code text chars/4 UNDER-estimates by ~1.3–2.2× (mean ratio ≈ 0.74,
// i.e. budget targets hold roughly 0.7× their nominal token count). This is
// conservative for context safety but means budget knobs are approximations,
// not exact counts. Margin is provider-dependent; recalibrate per provider.
export function estimateTokens(text) {
  return Math.max(1, Math.ceil((text ?? "").length / 4));
}
