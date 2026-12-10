Feature: Structure preservation (R4)
  Projection never adds, removes, reorders, or merges messages.

  Scenario: Message skeleton is untouched
    Given a conversation of user, assistant-with-tool-call, tool result, and assistant messages
    When the context is projected
    Then the projected list has the same length
    And role and toolCallId sequence match the input exactly

  Scenario: Old user messages stay verbatim (R11)
    Given an old user message of more than one line with a binding constraint in a later line
    When the context is projected
    Then its projected text is byte-identical to the original
    And the binding constraint is still present verbatim

  Scenario: Assistant tool-call message is never orphaned
    Given an old assistant message that contains tool calls
    When the context is projected
    Then the assistant message still exists before its tool result
    And its tool result is still present (digested, not deleted)

  Scenario: Parallel tool calls keep their pairing (C03)
    Given an old assistant message with two tool calls
    And two tool results for those calls
    When the context is projected
    Then both results still exist after the assistant message
    And each result keeps its toolCallId

  Scenario: Non-text content is never rewritten (C03)
    Given an old tool result with text and image parts
    When the context is projected
    Then the image part is byte-identical
    And the text part either stays verbatim or is digested lossily

  Scenario: Promotion hysteresis batches verbatim→digest transitions (R19)
    Given promotionHysteresis enabled with promotionHoldMessages 4
    And a history whose digest zone crosses the hold boundary
    When the context is projected
    Then the newest digest-zone messages up to the boundary stay verbatim
    And the boundary moves only in whole batches as history grows
