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

  Scenario: Uncaptured tool result is never digested (R13)
    Given a tool result whose original is not in the store
    When the context is projected
    Then the result stays verbatim in the projected context
    And no digest replaces it

  Scenario: Capture failure fails open with a warning (R13)
    Given capture cannot write (e.g. disk full or bad path)
    When a tool result completes
    Then the extension does not crash
    And a bounded warning is shown
    And the tool result is unchanged in context

  Scenario: Projection failure fails open (R13)
    Given projection raises an unexpected error
    When the context event fires
    Then pi receives the unmodified context
    And a bounded warning is shown

  Scenario: Store files have restrictive permissions (R13)
    Given the store is initialized on a POSIX filesystem
    Then the store directory is owner-only (0o700)
    And the store file is owner-only (0o600)

  Scenario: Native compaction keeps the archive route (R17)
    Given a session with captured entries
    When pi's native compaction completes
    Then Photon does not cancel or replace the compaction
    And a notice states the archive is retained and query recall still works
    And the compaction summary is never captured as a tool result

  Scenario: Resumed or forked session keeps its archive (R18)
    Given a session whose header points to a parent session with captured entries
    When the extension captures or recalls in the resumed session
    Then the store used is the one keyed by the session root
    And entries from the parent session are visible
