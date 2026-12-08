Feature: Tool-result digests (R3)
  Older tool results are replaced by stable, lossy digest lines generated
  only from stored content.

  Scenario: Old tool result beyond toolContextTokens is digested
    Given a conversation with a stored tool result "bash" older than the verbatim budgets
    When the context is projected
    Then its text starts with the marker "⟨photon:digest"
    And the digest contains the entry id, the tool name, the input gist "grep -rn photon src", and the outcome "ok"
    And the digest ends with a memory_recall hint naming the same id
    And the digest body is at most digestMaxTokens

  Scenario: Error results keep the error outcome in the digest
    Given a stored tool result with isError true
    When the context is projected
    Then the digest contains the outcome "error"

  Scenario: Digests are stable across repeated projections
    Given a stored tool result
    When the context is projected twice with unchanged input
    Then both projections produce the identical digest text

  Scenario: A tool result with no store entry is digested inline, never invented
    Given a conversation with an old tool result that was never captured
    When the context is projected
    Then its digest is derived from the message text itself and carries a no-store hint
