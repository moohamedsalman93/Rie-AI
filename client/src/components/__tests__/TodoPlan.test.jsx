import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { composerPlan, TodoPlan, parseTodoContent, splitPlan } from "../TodoPlan";

it("keeps the latest plan and regular tools across text blocks", () => {
  const first = {type:"tool", name:"write_todos", text:"Updated todo list to [{'content': 'Read', 'status': 'pending'}]"};
  const last = [{content:"Read",status:"completed"}, {content:"Check user's file",status:"in_progress"}];
  const other = [{type:"text",text:"Working"}, {type:"tool",name:"read_file"}];
  expect(parseTodoContent(first.text)[0].content).toBe("Read");
  const {plan,rest} = splitPlan([first,...other,{...first,text:JSON.stringify(last)}]);
  expect(plan).toEqual(last);
  expect(rest).toEqual(other);
  const html = renderToStaticMarkup(<TodoPlan items={plan} streaming />);
  expect(html).toContain("1 of 2");
  expect(html).toContain("In progress");
});

it("collapses completed plans and preserves tool errors", () => {
  const html = renderToStaticMarkup(<TodoPlan items={[{content:"Read", status:"completed"}]} />);
  expect(html).toContain('aria-expanded="false"');
  const error = {type:"tool", name:"write_todos", text:"Error: invalid status"};
  expect(splitPlan([error]).rest).toEqual([error]);
});

it("pins only the latest reply plan and keeps its other blocks in chat", () => {
  const text = { type: "text", text: "Working" };
  const items = [{ content: "Review files", status: "in_progress" }];
  const bot = { id: "m1", from: "bot", blocks: [
    { type: "tool", name: "write_todos", text: JSON.stringify(items) }, text,
  ] };
  expect(composerPlan([bot])).toEqual({ message: bot, rest: [text], items });
  expect(composerPlan([bot, { from: "user" }])).toBeNull();
  expect(composerPlan([bot, { from: "bot", blocks: [text] }])).toBeNull();
  expect(composerPlan([bot], {})).toBeNull();
  expect(composerPlan([])).toBeNull();
});

it("keeps an active attached plan to one row until opened", () => {
  const items = [{ content: "First", status: "completed" }, { content: "Next", status: "in_progress" }];
  const html = renderToStaticMarkup(<TodoPlan items={items} attached streaming />);
  expect(html).toContain('aria-expanded="false"');
  expect(html).toContain("Next");
  expect(html).toContain("1 of 2");
  expect(html).not.toContain("<ol");
  expect(html).not.toContain("First");
});
