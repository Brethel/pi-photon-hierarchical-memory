Feature: Verbatim capture (R1)
  Every completed tool result is stored verbatim, append-only, before any
  shrinking happens. Oversized entries are truncated with a flag.

  Scenario: Tool result is captured to the sidecar store
    Given an extension session with an empty store
    When the tool "bash" completes with input {"command":"grep -rn photon src"} and text "photon.rank = 32"
    Then the store contains exactly 1 entry
    And the entry with toolCallId "call-1" has tool "bash", verbatim text "photon.rank = 32", and id set
    And no tool result content was modified at capture time

  Scenario: Oversized tool result is truncated in the store
    Given an extension session with an empty store and maxStoreEntryBytes 100
    When the tool "read" completes with text longer than 100 characters
    Then the stored entry text is at most 100 characters and has truncated true
    And the in-context tool result is unchanged

  Scenario: Capture is append-only and preserves earlier entries
    Given the store already contains 2 entries
    When another tool result completes
    Then the store contains exactly 3 entries and the first 2 are unchanged

  Scenario: Photon's own recall results are not re-captured (R10)
    Given an extension session with a store containing one captured entry
    When the "memory_recall" tool completes with a result echoing the original
    Then the store still contains exactly 1 entry
