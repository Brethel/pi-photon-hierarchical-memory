# Changelog

## Unreleased (v0.2 work, per docs/PHOTON_V0.2_PLAN.md)

- F20: store read cache — projection at 1000 turns down from ~21 s to ~46 ms.
- F17: ephemeral sessions (no session file) no longer crash capture; they are
  skipped with no store.
- R10: results of `memory_recall` are no longer re-captured (no archive growth
  per recall).
- R11: user messages are now always kept verbatim in projection (binding
  instructions can no longer be lost to digesting; audit F01/C01).
- R12: memory_recall reports honest completeness (captureComplete,
  retrievalComplete) and paginates oversized originals with offset/limit;
  recall-by-id is bounded (audit F02/F18).

## 0.1.0

Initial release. Hierarchical memory shrinking for pi agent context:
tool-result capture, digest projection, recall tool (`memory_recall`),
anti-fabrication rules, `photon-stats` command.
