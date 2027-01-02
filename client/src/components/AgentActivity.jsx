import React, { useState } from "react";
import { Check, ChevronDown, CircleSlash, Loader2, Square, XCircle } from "./common/icons";
import { MarkdownMessage } from "./MarkdownMessage";

const activityNames = {
  read_system_logs: "Reading system logs",
  run_terminal_command: "Running a command",
  get_desktop_state: "Checking the desktop",
  internet_search: "Searching the web",
  read_file: "Reading a file",
  write_file: "Writing a file",
  edit_file: "Editing a file",
  write_todos: "Updating the plan",
  load_skill: "Loading instructions",
};

function describe(event) {
  const text = typeof event === "string" ? event : event?.message || "";
  return text.replace(/^Executing ([\w_]+)$/i, (_, tool) =>
    activityNames[tool] || "Using " + tool.replace(/_/g, " "));
}

export function AgentActivity({ task, status, events = [], latest, result, error, onStop, role, image, children }) {
  const [open, setOpen] = useState(false);
  const running = ["running", "queued", "started", "pending"].includes(status);
  const failed = status === "failed" || status === "error";
  const stopped = ["cancelled", "canceled", "stopped"].includes(status);
  const complete = ["completed", "done", "success"].includes(status);
  const Icon = running ? Loader2 : failed ? XCircle : complete ? Check : CircleSlash;
  const steps = (events || []).map(describe).filter(Boolean);
  const current = describe(latest) || steps.at(-1);
  const label = running ? (current || (status === "queued" ? "Queued" : "Working")) :
    failed ? "Failed" : stopped ? "Stopped" : complete ? "Done" : "Status unavailable";
  const output = error || result;
  return (
    <section className="w-full min-w-0 max-w-2xl rounded-xl bg-neutral-900/60 text-xs">
      <div className="flex items-center gap-1 rounded-xl pr-1.5 hover:bg-neutral-800/50">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-start gap-2.5 rounded-xl px-3 py-2.5 text-left focus-visible:ring-1 focus-visible:ring-emerald-500">
          {image ? <img className="mt-0.5 h-5 w-5 rounded-full" alt="" src={image} /> :
            <Icon size={15} className={"mt-0.5 shrink-0 " + (running ? "text-emerald-400 motion-safe:animate-spin" :
              failed ? "text-red-400" : complete ? "text-emerald-400" : "text-neutral-500")} />}
          <span className="min-w-0 flex-1">
            <span className={"block font-medium leading-[18px] text-neutral-100 [overflow-wrap:anywhere] " + (open ? "" : "line-clamp-2")}>
              {task || "Background task"}
            </span>
            <span className="mt-1 flex items-center gap-2 text-[11px] leading-4">
              <span className="shrink-0 capitalize text-neutral-400">{role || "Agent"}</span>
              <span className="h-0.5 w-0.5 shrink-0 rounded-full bg-neutral-500" />
              <span aria-live="polite" className={"truncate " + (running ? "text-emerald-400" : failed ? "text-red-400" : "text-neutral-400")}>{label}</span>
            </span>
          </span>
          <ChevronDown size={14} className={"mt-1 shrink-0 text-neutral-500 transition-transform " + (open ? "rotate-180" : "")} />
        </button>
        {running && onStop && <button type="button" title="Stop agent" aria-label="Stop subagent" onClick={onStop}
          className="rounded-full p-2 text-neutral-400 hover:bg-red-500/10 hover:text-red-400"><Square size={11} fill="currentColor" /></button>}
      </div>
      {open && <div className="mx-3 max-h-72 space-y-3 overflow-y-auto overscroll-contain border-t border-neutral-800 py-3 text-neutral-300 select-text custom-scrollbar">
        {steps.length > 0 && <ol className="ml-2 space-y-2 border-l border-neutral-700">
          {steps.map((step, i) => <li key={i} className="relative pl-4 leading-5 [overflow-wrap:anywhere]">
            <span className={"absolute -left-1 top-1.5 h-2 w-2 rounded-full " + (running && i === steps.length - 1 ? "bg-emerald-400" : "bg-neutral-600")} />{step}
          </li>)}
        </ol>}
        {output ? <MarkdownMessage content={typeof output === "string" ? output : JSON.stringify(output)} /> :
          !steps.length && !children && <p className="text-neutral-400">{running ? "Waiting for the first update…" : "No additional details."}</p>}
        {children}
      </div>}
    </section>
  );
}
