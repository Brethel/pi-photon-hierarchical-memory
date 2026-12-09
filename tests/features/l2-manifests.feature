Feature: L2 chunk manifests (R16, E05)
  Older digests collapse into bounded, deterministic manifests. Message
  pairing survives; every dropped digest stays recallable by id or search.

  Scenario: Digests collapse into manifests
    Given a history with 60 digested exchanges and l2 enabled
    When the context is projected
    Then the projected list is much shorter than the input
    And the surviving messages carry ⟨photon:manifest⟩ text
    And the manifest lists the store ids of its members

  Scenario: Manifests are deterministic and stable under appends
    Given a projected history
    When the same history is projected again, and again after appending new messages
    Then existing manifest texts are byte-identical
    And only the newest chunks change

  Scenario: Projected historical cost is bounded
    Given histories of 100, 1000, and 10000 digested exchanges
    When each is projected with fixed configuration
    Then the projected message count stays within a small constant
    And no manifest exceeds the chunk budget

  Scenario: Pairing is never orphaned
    Given a collapsed history containing assistant tool calls
    When the context is projected
    Then every tool result in the output has its assistant caller present

  Scenario: Verbatim and user content is never dropped
    Given a history where some tool results were never captured and user messages appear throughout
    When the context is projected
    Then all user messages are still present verbatim
    And uncaptured tool results are still present verbatim

  Scenario: Dropped digests remain reachable
    Given a digest dropped into a manifest
    When memory_recall is called with the digest's id
    Then the exact original is returned
