Feature: Anti-fabrication rules (R6)

  Scenario: System prompt gains the rules when active
    Given an active extension session
    When the next agent run starts
    Then the system prompt contains "lossy"
    And the system prompt contains "memory_recall"
    And the system prompt instructs never to quote a digest as the original

  Scenario: Rules are appended once per turn, not duplicated by chaining
    Given the extension handled the previous run's system prompt
    When the next agent run starts
    Then the appended rules block appears exactly once in the prompt

  Scenario: Optional recall nudge adds one rule when enabled (E02)
    Given a config with recallNudge true
    When before_agent_start fires
    Then the system prompt includes the recall-before-answering rule
    And with recallNudge false the rule is absent
