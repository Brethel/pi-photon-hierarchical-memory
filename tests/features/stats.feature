Feature: Statistics (R8)

  Scenario: Stats report the zones and savings
    Given a projected session with verbatim, tool-digest, and message-digest zones
    When /photon-stats runs
    Then the report contains tokensBefore, tokensAfter, and a positive estimated savings
    And the report contains the store entry count
    And no session entry was written or modified by the command

  Scenario: Empty session reports zeros without error
    Given a session with no tool results and no projection yet
    When /photon-stats runs
    Then the report contains zeros for after-projection accounting and no error

  Scenario: Stats distinguish protected content from budget overflow (R15)
    Given a projection with protected verbatim user content
    When photon-stats runs
    Then it reports the protected token weight separately
    And when maxProjectedTokens is exceeded it reports OVERFLOW
    And it never claims an unconditional hard cap
