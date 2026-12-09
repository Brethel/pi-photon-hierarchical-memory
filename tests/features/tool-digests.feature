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

  Scenario: Shell digest gists the command and truncation state (E03)
    Given an old bash tool result captured with command "npm test" and truncation details
    When the context is projected
    Then the digest header contains the command verbatim
    And the header notes output truncation
    And no exit code is claimed (it was not captured)

  Scenario: Read digest gists path and range (E03)
    Given an old read tool result captured with path "src/x.js" offset 10 limit 5
    When the context is projected
    Then the digest header contains the path and the range

  Scenario: Search digest gists pattern and scope (E03)
    Given an old grep tool result captured with pattern "photon" and path "src"
    When the context is projected
    Then the digest header contains the pattern and the scope
