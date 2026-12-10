# Update notes

## 0.2.0

Behavior changes to know about when upgrading from 0.1.x:

- **User messages are always kept verbatim** in projection (R11). Old user
  messages no longer shrink — binding instructions can no longer be lost.
- **Uncaptured tool results are never digested** (R13): a result whose
  original was not successfully stored stays verbatim instead of becoming an
  unresolvable digest.
- **L2 manifests are on by default** (`l2: true`, R16): older digests collapse
  into bounded chunk manifests. Set `l2: false` for v0.1-style per-message
  digests.
- **Config changes**: `pinErrorResults` was removed (it never did anything) —
  it is now rejected as an unknown key. New knobs: `maxProjectedTokens`
  (overflow reporting target), `l2`, `l2ChunkMessages`, `l2MaxManifests`,
  `recallNudge` (off), `promotionHysteresis` (off).
- **Recall replies changed shape**: honesty labels (capture/retrieval
  completeness) and pagination footers are part of every reply; query search
  now returns excerpts centered on the match for oversized entries.
- **Store keyed by session root** (R18): resumed (`--continue`) and forked
  sessions now keep and share the archive of their ancestors. Existing
  archives remain readable; no migration needed.
- Budgets are documented as targets, not hard caps (R15); `/photon-stats`
  reports protected-content weight and overflow explicitly, and gained a
  machine-readable `json` mode.

Nothing else to migrate: the store format is unchanged and additive
(`leafId`, `details` fields are new but optional).
