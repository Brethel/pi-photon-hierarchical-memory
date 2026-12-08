Feature: Store safety (R9)

  Scenario: Store lives inside the session directory
    Given an extension session
    When the store is initialized
    Then the store file path is under the session directory

  Scenario: Search treats query as literal text
    Given a store with an entry containing "../../etc/passwd"
    When memory_recall is searched with query "passwd"
    Then only the stored text is returned as plain text
    And no filesystem read is attempted for the query

  Scenario: Untrusted project config is never read
    Given a project config file exists and the project is not trusted
    When the config is loaded
    Then no project-local config content appears in the effective config
