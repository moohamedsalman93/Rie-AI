import React, { useState } from "react";

export function clipboardTitle(title) {
  return title?.replace(/^\s*\[Clipboard Content\]\s*:\s*/i, "") || "Untitled Chat";
}

export function UserMessageText({ text, clipboard }) {
  const [expanded, setExpanded] = useState(false);
  if (!clipboard || clipboard.trim() === text?.trim()) return text || clipboard || null;

  const lines = clipboard.split("\n", 6);
  const long = clipboard.length > 300 || lines.length > 5;
  const preview = lines.slice(0, 5).join("\n").slice(0, 300).trimEnd();
  return (
    <>
      {text}
      <div className={"whitespace-pre-wrap [overflow-wrap:anywhere] " +
        (text?.trim() ? "mt-2 border-l-2 border-neutral-700 pl-3 text-neutral-300" : "")}>
        {long && !expanded ? preview + "…" : clipboard}
      </div>
      {long && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          className="mt-1 block text-xs font-medium text-neutral-400 hover:text-neutral-100">
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </>
  );
}
