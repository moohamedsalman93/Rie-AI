import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { ThinkingBlock } from "../ThinkingBlock";

it("does not restart the timer for an interrupted message", () => {
  const block = { isThinking: true, startTime: 1, text: "unfinished" };
  const html = renderToStaticMarkup(<ThinkingBlock block={block} />);
  expect(html).toContain("Thinking interrupted");
  expect(html).not.toContain("unfinished");
  expect(renderToStaticMarkup(<ThinkingBlock block={block} isStreaming />)).toContain("unfinished");
});
