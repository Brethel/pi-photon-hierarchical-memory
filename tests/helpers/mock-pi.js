// Minimal mock of the pi ExtensionAPI surface used by this extension.
// Used by acceptance tests and the integration test. No pi dependency.
import { join } from "node:path";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";

export function makeSessionDir() {
  return mkdtempSync(join(tmpdir(), "photon-mem-"));
}

export function createMockPi({ sessionDir = makeSessionDir() } = {}) {
  const handlers = new Map();
  const tools = new Map();
  const commands = new Map();
  const sessionFile = join(sessionDir, "session.jsonl");

  const pi = {
    sessionDir,
    sessionFile,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(fn);
    },
    registerTool(def) {
      tools.set(def.name, def);
    },
    registerCommand(name, def) {
      commands.set(name, def);
    },
    // test helpers -----------------------------------------------------
    // Returns the last non-undefined handler return; undefined when every
    // handler passed the event through (matches pi's contract for `context`).
    async fire(name, event, ctx) {
      let result;
      for (const fn of handlers.get(name) ?? []) {
        const out = await fn(event, ctx);
        if (out !== undefined) result = out;
      }
      return result;
    },
    getTool(name) {
      return tools.get(name);
    },
    async runCommand(name, args, ctx) {
      const def = commands.get(name);
      if (!def) throw new Error(`no command ${name}`);
      return def.handler(args, ctx);
    },
  };

  return { pi, handlers, tools, commands, sessionDir, sessionFile };
}

export function createMockContext({ sessionDir, sessionFile, trusted = true, leafId = "leaf-main" } = {}) {
  return {
    cwd: sessionDir,
    hasUI: false,
    mode: "test",
    isProjectTrusted: () => trusted,
    getContextUsage: () => ({ tokens: 0 }),
    ui: {
      notify(message) {
        this.lastNotification = message;
        return message;
      },
    },
    sessionManager: {
      getSessionFile: () => sessionFile,
      getSessionDir: () => sessionDir,
      getSessionId: () => "test-session",
      getEntries: () => [],
      getLeafId: () => leafId,
      getBranch: () => [{ id: leafId }],
    },
  };
}
