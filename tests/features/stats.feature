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
