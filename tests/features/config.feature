Feature: Configuration (R7)

  Scenario: Defaults are used without config files
    Given no config files exist
    When the config is loaded
    Then keepRecentTokens is 6000, toolContextTokens is 3000, chunkTokens is 2048, digestMaxTokens is 60

  Scenario: Project config overrides defaults
    Given a project config with keepRecentTokens 1000
    When the config is loaded for a trusted project
    Then keepRecentTokens is 1000 and the other budgets are defaults

  Scenario: Invalid budgets are rejected with a clear error
    Given a project config with keepRecentTokens -5
    When the config is loaded
    Then a validation error names the key "keepRecentTokens"
    And defaults are used

  Scenario: Project config is not read from untrusted projects
    Given a project config exists and the project is not trusted
    When the config is loaded
    Then defaults are used and no project file was read
