Feature: Recall tool (R5)

  Scenario: Recall by id returns the exact original
    Given a store containing entry id "ab12cd" with verbatim text "line one\nexit code 3"
    When memory_recall is called with {"id":"ab12cd"}
    Then the reply contains exactly the original text
    And the reply states it is the exact original

  Scenario: Recall by query returns bounded verbatim matches, newest first
    Given a store with 3 matching entries and 1 non-matching entry
    When memory_recall is called with {"query":"exit code"}
    Then the reply contains every matching entry id in newest-first order
    And the reply does not contain the non-matching entry
    And each match is verbatim stored text capped at the retrieval budget

  Scenario: Recall with unknown id reports the miss without guessing
    Given a store without id "zzzzzz"
    When memory_recall is called with {"id":"zzzzzz"}
    Then the reply says the id is not in the store and lists no content

  Scenario: Truncated capture is labeled, never passed off as complete (R12)
    Given a store entry whose content was truncated at capture time
    When memory_recall is called with {"id":"<that entry>"}
    Then the reply states capture is incomplete
    And the reply meta reports captureComplete false

  Scenario: Oversized original is paginated, not dumped (R12)
    Given a store entry with content far larger than the retrieval budget
    When memory_recall is called with {"id":"<that entry>"}
    Then the reply holds at most one page
    And the reply names the next offset to fetch
    And concatenating all pages reproduces the stored original exactly

  Scenario: Search stays within the active branch (R14)
    Given records captured under two different branch tips in one session
    When memory_recall is searched while the second branch is active
    Then only records from the active branch ancestry are returned
    And explicit lookup by id still finds a record from the other branch
