// Config loading + validation. Budgets mirror PHOTON's runtime knobs
// (see docs/PLAN.md §5). Defaults; global file; trusted project file.
//
// Budget semantics (R15, audit C07/F07): budgets are TARGETS, not hard caps.
// Protected content (user instructions per R11, uncaptured originals per R13)
// takes precedence; when protection pushes the projected context over
// maxProjectedTokens, stats report the overflow instead of silently
// weakening protection. There is no unconditional hard cap.
import { readFileSync } from "node:fs";

export const DEFAULT_CONFIG = {
  keepRecentTokens: 6000, // verbatim window target (R2)
  toolContextTokens: 3000, // verbatim budget for older tool results (R3)
  chunkTokens: 2048, // digest grouping granularity (informational in v1)
  digestMaxTokens: 60, // digest body cap (R3)
  retrievalChars: 2048, // memory_recall output cap (R5)
  maxStoreEntryBytes: 65536, // per-entry store cap (R1, R9)
  digestModel: "heuristic", // "heuristic" | "auto" (phase 2)
  maxProjectedTokens: null, // optional projected-context target; overflow reported, never silently weakened (R15)
  l2: true, // R16: collapse old digests into bounded chunk manifests
  recallNudge: false, // E02: extra recall-before-answering rule (experimental)
  // E06: batch promotion of newly-aging messages. Default off — enable only
  // after measuring the cache trade-off for your provider
  // (npm run compare:promotion).
  promotionHysteresis: false,
  promotionHoldMessages: 4, // newest digest-zone messages held verbatim before batch promotion
  l2ChunkMessages: 20, // messages per L2 manifest chunk
  l2MaxManifests: 8, // manifest cap; older chunks merge into one aggregate line
  enabled: true,
};

const BUDGET_KEYS = ["keepRecentTokens", "toolContextTokens", "chunkTokens", "digestMaxTokens", "retrievalChars", "maxStoreEntryBytes", "l2ChunkMessages", "l2MaxManifests", "promotionHoldMessages"];
const OPTIONAL_BUDGET_KEYS = ["maxProjectedTokens"]; // null = disabled
const BOOL_KEYS = ["enabled", "l2", "recallNudge", "promotionHysteresis"];
const STRING_KEYS = ["digestModel"];
const ALL_KEYS = [...BUDGET_KEYS, ...OPTIONAL_BUDGET_KEYS, ...BOOL_KEYS, ...STRING_KEYS];

function isPositiveInt(v) {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

// Returns { config, errors[] }. Valid keys overwrite defaults; invalid keys
// keep defaults and produce an error naming the key.
export function validateConfig(raw) {
  const config = { ...DEFAULT_CONFIG };
  const errors = [];
  if (raw === undefined || raw === null) return { config, errors };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { config, errors: ["config must be a JSON object"] };
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!ALL_KEYS.includes(key)) {
      errors.push(`unknown config key "${key}"`);
      continue;
    }
    if (BUDGET_KEYS.includes(key)) {
      if (isPositiveInt(value)) config[key] = value;
      else errors.push(`config key "${key}" must be a positive integer, got ${JSON.stringify(value)}`);
    } else if (OPTIONAL_BUDGET_KEYS.includes(key)) {
      if (value === null || isPositiveInt(value)) config[key] = value;
      else errors.push(`config key "${key}" must be a positive integer or null, got ${JSON.stringify(value)}`);
    } else if (BOOL_KEYS.includes(key)) {
      if (typeof value === "boolean") config[key] = value;
      else errors.push(`config key "${key}" must be a boolean, got ${JSON.stringify(value)}`);
    } else if (STRING_KEYS.includes(key)) {
      if (typeof value === "string" && value.length > 0) config[key] = value;
      else errors.push(`config key "${key}" must be a non-empty string`);
    }
  }
  return { config, errors };
}

function readJsonFile(path, errors) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    errors.push(`cannot read config ${path}: ${err.message}`);
    return undefined;
  }
}

// opts: { globalPath?, projectPath?, projectTrusted, globalConfig?, projectConfig? }
// Explicit config objects (test seam) take precedence over file paths.
export function loadConfig(opts = {}) {
  const errors = [];
  let merged = {};
  if (opts.globalConfig !== undefined) {
    merged = { ...merged, ...opts.globalConfig };
  } else if (opts.globalPath) {
    merged = { ...merged, ...readJsonFile(opts.globalPath, errors) };
  }
  const trusted = opts.projectTrusted !== false;
  if (opts.projectConfig !== undefined) {
    if (trusted) merged = { ...merged, ...opts.projectConfig };
  } else if (opts.projectPath && trusted) {
    // R9: project-local config is only read for trusted projects.
    merged = { ...merged, ...readJsonFile(opts.projectPath, errors) };
  }
  const { config, errors: validationErrors } = validateConfig(merged);
  return { config, errors: [...errors, ...validationErrors] };
}

export { estimateTokens as estimateTokensDefault } from "./estimator.js";
