import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { toView, applyViews } from "../../src/adapter.js";

function piToolResultMessage(text, toolCallId, toolName = "bash") {
  return {
    role: "toolResult",
    toolCallId,
    toolName,
    content: [{ type: "text", text }],
  };
}

function piUserMessage(text) {
  return { role: "user", content: [{ type: "text", text }] };
}

function piAssistantMessage(text, extra = {}) {
  return { role: "assistant", content: [{ type: "text", text }], ...extra };
}

describe("toView", () => {
  it("maps roles, text, tool metadata", () => {
    const piMessages = [
      piUserMessage("hello"),
      piAssistantMessage("working", { toolCallIds: ["t1"] }),
      piToolResultMessage("result text", "t1"),
    ];
    const { views } = toView(piMessages);
    assert.deepEqual(views.map((v) => v.role), ["user", "assistant", "toolResult"]);
    assert.equal(views[0].text, "hello");
    assert.equal(views[1].text, "working");
    assert.deepEqual(views[1].toolCallIds, ["t1"]);
    assert.equal(views[2].text, "result text");
    assert.equal(views[2].toolCallId, "t1");
    assert.equal(views[2].toolName, "bash");
  });

  it("joins multiple text parts and skips non-text parts", () => {
    const piMessages = [
      {
        role: "user",
        content: [
          { type: "text", text: "one " },
          { type: "image", data: "..." },
          { type: "text", text: "two" },
        ],
      },
    ];
    const { views } = toView(piMessages);
    assert.equal(views[0].text, "one \ntwo");
  });

  it("empty content yields empty text without crash", () => {
    const { views } = toView([{ role: "user", content: [] }]);
    assert.equal(views[0].text, "");
  });
});

describe("applyViews", () => {
  it("writes view text back into the first text part, blanks the rest", () => {
    const piMessages = [
      {
        role: "user",
        content: [
          { type: "text", text: "part one" },
          { type: "image", data: "..." },
          { type: "text", text: "part two" },
        ],
      },
    ];
    const { views } = toView(piMessages);
    views[0].text = "⟨photon:digest⟩ digested";
    applyViews(piMessages, views);
    assert.equal(piMessages[0].content[0].text, "⟨photon:digest⟩ digested");
    assert.equal(piMessages[0].content[2].text, "");
    assert.equal(piMessages[0].content[1].type, "image"); // untouched
  });

  it("leaves non-text-only messages alone when text unchanged", () => {
    const piMessages = [piUserMessage("keep me")];
    const { views } = toView(piMessages);
    applyViews(piMessages, views); // no change
    assert.equal(piMessages[0].content[0].text, "keep me");
  });

  it("preserves message identity: no clones added or removed", () => {
    const piMessages = [piUserMessage("a"), piToolResultMessage("b", "t1")];
    const before = piMessages.map((m) => m);
    const { views } = toView(piMessages);
    views[1].text = "digested";
    applyViews(piMessages, views);
    assert.equal(piMessages.length, 2);
    assert.equal(piMessages[0], before[0]);
    assert.equal(piMessages[1], before[1]);
  });
});
