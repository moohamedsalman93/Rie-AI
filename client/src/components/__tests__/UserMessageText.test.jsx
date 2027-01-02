import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { UserMessageText, clipboardTitle } from "../UserMessageText";

it("shows a paste once without a clipboard heading", () => {
  expect(renderToStaticMarkup(<UserMessageText clipboard="Open Notepad" />)).toBe("<div class=\"whitespace-pre-wrap [overflow-wrap:anywhere] \">Open Notepad</div>");
  expect(renderToStaticMarkup(<UserMessageText clipboard="Hello" text="Hello" />)).toBe("Hello");
});
it("keeps long pastes expandable and preserves the prompt", () => {
  const html = renderToStaticMarkup(<UserMessageText text="Summarize" clipboard={"a".repeat(400)} />);
  expect(html).toContain("Summarize");
  expect(html).toContain("Show more");
  expect(html).not.toContain("a".repeat(301));
});
it("removes only leading clipboard markers from titles", () => {
  expect(clipboardTitle("[Clipboard Content]: Open Notepad")).toBe("Open Notepad");
  expect(clipboardTitle("Review [Clipboard Content]: sample")).toBe("Review [Clipboard Content]: sample");
});
