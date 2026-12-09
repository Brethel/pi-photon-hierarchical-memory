import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateConfig, loadConfig, DEFAULT_CONFIG, estimateTokensDefault } from "../../src/config.js";

describe("validateConfig", () => {
  it("accepts a valid config", () => {
    const { config, errors } = validateConfig({ keepRecentTokens: 100, chunkTokens: 10 });
    assert.equal(errors.length, 0);
    assert.equal(config.keepRecentTokens, 100);
    assert.equal(config.chunkTokens, 10);
    assert.equal(config.toolContextTokens, DEFAULT_CONFIG.toolContextTokens);
  });

  it("rejects non-positive-integer budgets naming the key", () => {
    for (const bad of [-5, 0, 1.5, "big", null]) {
      const { errors } = validateConfig({ keepRecentTokens: bad });
      assert.ok(errors.some((e) => e.includes("keepRecentTokens")), `bad=${bad}`);
    }
  });

  it("rejects unknown keys", () => {
    const { errors } = validateConfig({ hackerKey: true });
    assert.ok(errors.some((e) => e.includes("hackerKey")));
  });

  it("rejects non-boolean enabled", () => {
    const { errors } = validateConfig({ enabled: "yes" });
    assert.ok(errors.some((e) => e.includes("enabled")));
  });

  it("accepts maxProjectedTokens as positive integer or null (R15)", () => {
    const ok = validateConfig({ maxProjectedTokens: 100000 });
    assert.equal(ok.errors.length, 0);
    assert.equal(ok.config.maxProjectedTokens, 100000);
    const off = validateConfig({ maxProjectedTokens: null });
    assert.equal(off.errors.length, 0);
    assert.equal(off.config.maxProjectedTokens, null);
    const bad = validateConfig({ maxProjectedTokens: 0 });
    assert.ok(bad.errors.some((e) => e.includes("maxProjectedTokens")));
  });

  it("removed pinErrorResults knob is now an unknown key (F19)", () => {
    const { errors } = validateConfig({ pinErrorResults: true });
    assert.ok(errors.some((e) => e.includes("pinErrorResults")));
  });

  it("rejects non-string digestModel", () => {
    const { errors } = validateConfig({ digestModel: 42 });
    assert.ok(errors.some((e) => e.includes("digestModel")));
  });

  it("invalid values fall back to defaults", () => {
    const { config } = validateConfig({ digestMaxTokens: -1 });
    assert.equal(config.digestMaxTokens, DEFAULT_CONFIG.digestMaxTokens);
  });
});

describe("loadConfig", () => {
  it("defaults when no paths given", () => {
    const { config, errors } = loadConfig({ projectTrusted: true });
    assert.deepEqual(config, DEFAULT_CONFIG);
    assert.equal(errors.length, 0);
  });

  it("merges global then project (project wins), trusted only", () => {
    const { config } = loadConfig({
      globalConfig: { keepRecentTokens: 500 },
      projectConfig: { keepRecentTokens: 900 },
      projectTrusted: true,
    });
    assert.equal(config.keepRecentTokens, 900);
  });

  it("ignores project config when untrusted", () => {
    const { config } = loadConfig({
      globalConfig: { keepRecentTokens: 500 },
      projectConfig: { keepRecentTokens: 900 },
      projectTrusted: false,
    });
    assert.equal(config.keepRecentTokens, 500);
  });

  it("collects errors from both files, keeps valid keys", () => {
    const { config, errors } = loadConfig({
      globalConfig: { chunkTokens: -2, toolContextTokens: 77 },
      projectTrusted: true,
    });
    assert.ok(errors.some((e) => e.includes("chunkTokens")));
    assert.equal(config.toolContextTokens, 77);
    assert.equal(config.chunkTokens, DEFAULT_CONFIG.chunkTokens);
  });
});

describe("estimateTokensDefault", () => {
  it("scales with length, minimum 1", () => {
    assert.equal(estimateTokensDefault(""), 1);
    assert.equal(estimateTokensDefault("abcd"), 1);
    assert.equal(estimateTokensDefault("a".repeat(400)), 100);
  });
});
