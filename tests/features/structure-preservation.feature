Feature: Structure preservation (R4)
  Projection never adds, removes, reorders, or merges messages.

  Scenario: Message skeleton is untouched
    Given a conversation of user, assistant-with-tool-call, tool result, and assistant messages
    When the context is projected
    Then the projected list has the same length
    And role and toolCallId sequence match the input exactly

  Scenario: Old user message keeps its first line
    Given an old user message of more than one line
    When the context is projected
    Then its projected text starts with the original first line
    And it is marked as a digest

  Scenario: Assistant tool-call message is never orphaned
    Given an old assistant message that contains tool calls
    When the context is projected
    Then the assistant message still exists before its tool result
    And its tool result is still present (digested, not deleted)
