import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Circle, CircleDashed, ListChecks } from "./common/icons";

export function parseTodoContent(raw) {
  let items = raw;
  if (typeof raw === "string") {
    const list = raw.match(/\[[\s\S]*\]/)?.[0];
    if (!list) return null;
    try {
      items = JSON.parse(list);
    } catch {
      // Older LangChain messages contain Python's list representation.
      try {
        items = JSON.parse(list.replace(/"(?:\\.|[^"\\])*"|'((?:\\.|[^'\\])*)'/g,
          (token, single) => single === undefined ? token :
            '"' + single.replace(/\\'/g, "'").replace(/"/g, '\\"') + '"'));
      } catch {
        return null;
      }
    }
  }
  if (!Array.isArray(items) || !items.every(item =>
    typeof item?.content === "string" && item.content.trim())) return null;
  return items;
}

export function splitPlan(blocks) {
  let plan = null;
  const rest = blocks.filter(block => {
    if (block.type !== "tool" || !/^write[ _]todos$/i.test(block.name)) return true;
    const items = parseTodoContent(block.text);
    if (!items) return true;
    plan = items;
    return false;
  });
  return { plan, rest };
}

export function composerPlan(messages, voiceControls) {
  const message = messages?.at(-1);
  if (voiceControls || message?.from !== "bot" || !message.blocks?.length) return null;
  const { plan, rest } = splitPlan(message.blocks);
  return plan?.length ? { message, items: plan, rest } : null;
}

export function TodoPlan({ items, streaming = false, attached = false }) {
  const [expanded, setExpanded] = useState(null);
  const done = items.filter(item => item.status === "completed").length;
  const complete = done === items.length;
  const open = expanded ?? (!attached && !complete);
  const panel = useRef(null);
  useEffect(() => {
    if (!attached || !open) return;
    const dismiss = event => {
      if (!panel.current?.contains(event.target)) setExpanded(false);
    };
    const escape = event => {
      if (event.key === "Escape") setExpanded(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [attached, open]);
  const current = items.find(item => item.status === "in_progress");
  return (
    <section ref={panel} aria-label="Task plan" className={attached
      ? "relative w-full min-w-0 text-xs"
      : "my-2 w-full min-w-0 overflow-hidden rounded-xl border border-neutral-800 bg-neutral-850 text-xs"}>
      <button type="button" aria-expanded={open} onClick={() => setExpanded(!open)}
        className={"flex w-full items-center gap-2 text-left hover:bg-neutral-750 focus-visible:ring-inset focus-visible:ring-emerald-400 " +
          (attached ? "h-7 rounded-lg px-1" : "px-3 py-2.5")}>
        <ListChecks size={16} className="shrink-0 text-emerald-400" />
        <span className="font-semibold text-neutral-100">{complete ? "Plan complete" : "Plan"}</span>
        {attached && current && <span title={current.content} className="min-w-0 truncate text-neutral-400">{current.content}</span>}
        <span className="ml-auto shrink-0 tabular-nums text-neutral-400" aria-live="polite">{done} of {items.length}</span>
        <ChevronDown size={14} className={"shrink-0 text-neutral-400 " + (open !== attached ? "rotate-180" : "")} />
      </button>
      {!attached && <div className="mx-3 mb-2.5 flex gap-1" aria-hidden="true">
        {items.map(({status}, i) => (
          <div key={i} className={"h-1 flex-1 rounded-full " + (status === "completed" ? "bg-emerald-400" :
            status === "in_progress" ? "bg-emerald-400/40" : "bg-neutral-700")} />
        ))}
      </div>}
      {open ? (
        <ol className={"custom-scrollbar max-h-[min(30vh,14rem)] overflow-y-auto overscroll-contain space-y-0.5 px-2 pb-2 " +
          (attached ? "absolute inset-x-0 bottom-full z-20 mb-2 rounded-xl border border-neutral-700 bg-neutral-900 pt-2 shadow-xl" : "")}>
          {items.map(({content, status}, i) => {
            const active = status === "in_progress";
            const checked = status === "completed";
            const Icon = checked ? Check : active ? CircleDashed : Circle;
            return (
              <li key={i} className={"flex items-start gap-2 rounded-lg px-1.5 py-1.5 leading-4 " +
                (active ? "bg-emerald-400/10 text-neutral-100" : checked ? "text-neutral-400" : "text-neutral-300")}>
                <Icon size={14} aria-hidden="true" className={"mt-px shrink-0 " +
                  (checked || active ? "text-emerald-400 " : "text-neutral-500 ") +
                  (active && streaming ? "motion-safe:animate-spin" : "")} />
                <span className="sr-only">{checked ? "Completed" : active ? "In progress" : "Pending"}. </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{content}</span>
              </li>
            );
          })}
        </ol>
      ) : !attached && current && <p className="truncate px-3 pb-2.5 text-neutral-300">{current.content}</p>}
    </section>
  );
}
