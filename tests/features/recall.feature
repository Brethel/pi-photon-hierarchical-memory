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
