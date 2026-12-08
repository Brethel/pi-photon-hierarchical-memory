Feature: Verbatim recent window (R2)
  The newest messages within keepRecentTokens pass through untouched.

  Scenario: Recent messages stay verbatim
    Given a conversation whose newest messages total less than keepRecentTokens
    When the context is projected
    Then every message in the newest window is byte-identical to its input
    And the message count and order are unchanged

  Scenario: Budget boundary is respected, not approximated upward
    Given a conversation where the last 2 messages exceed keepRecentTokens
    When the context is projected
    Then the newest message is untouched
    And the message that pushes the total over budget is in the digest zone
