import { useState, memo } from "react";
import {
  Network,
  Bot,
  Loader2,
  Check,
  X,
  XCircle,
  CircleSlash,
  RefreshCw,
  ChevronDown,
  Clock,
  ExternalLink,
  Terminal,
  Square,
  MessageSquare,
} from "lucide-react";
import { MarkdownMessage } from "./MarkdownMessage";

function formatRelativeTime(isoStr) {
  if (!isoStr) return "";
  try {
    const date = new Date(isoStr);
    const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    return date.toLocaleDateString();
  } catch {
    return "";
  }
}

function StatusBadge({ status }) {
  const normalized = (status || "").toLowerCase();
  if (normalized === "running" || normalized === "queued") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20 shrink-0">
        <Loader2 size={10} className="animate-spin" />
        <span>Working</span>
      </span>
    );
  }
  if (normalized === "completed") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
        <Check size={10} />
        <span>Done</span>
      </span>
    );
  }
  if (normalized === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-neutral-800 text-neutral-400 border border-neutral-700 shrink-0">
        <CircleSlash size={10} />
        <span>Stopped</span>
      </span>
    );
  }
  if (normalized === "failed") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-red-500/10 text-red-400 border border-red-500/20 shrink-0">
        <XCircle size={10} />
        <span>Failed</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-neutral-800 text-neutral-400 border border-neutral-700 shrink-0">
      {normalized || "Unknown"}
    </span>
  );
}

const SwarmJobCard = memo(({ job, isOtherChat, onCancel, onSelectThread }) => {
  const [expanded, setExpanded] = useState(false);
  const isRunning = job.status === "running" || job.status === "queued";
  const events = Array.isArray(job.events) ? job.events : [];
  const latestEvent = events.length > 0 ? events[events.length - 1]?.message : null;

  return (
    <div className="rounded-xl border border-white/[0.07] bg-neutral-900/60 overflow-hidden transition-colors hover:border-white/[0.12]">
      <div
        onClick={() => setExpanded((prev) => !prev)}
        className="flex items-start justify-between gap-2.5 p-3 cursor-pointer hover:bg-white/[0.02] transition-colors"
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="relative shrink-0 mt-0.5">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center border ${
                isRunning
                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                  : job.status === "completed"
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                  : job.status === "failed"
                  ? "bg-red-500/10 text-red-400 border-red-500/30"
                  : "bg-neutral-800 text-neutral-400 border-neutral-700"
              }`}
            >
              <Bot size={14} />
            </div>
            {isRunning && (
              <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-medium text-neutral-200 truncate">
                Background Subagent
              </span>
              <span className="text-[10px] font-mono text-neutral-500 truncate">
                {job.job_id}
              </span>
            </div>
            <p className="text-[11px] text-neutral-400 line-clamp-2 mt-0.5 leading-snug">
              {job.task || "Running background task"}
            </p>
            <div className="flex items-center gap-2 mt-1.5 text-[10px] text-neutral-500">
              <span>{formatRelativeTime(job.started_at)}</span>
              {job.mode && (
                <span className="px-1.5 py-0.2 rounded bg-neutral-800/80 text-neutral-400">
                  {job.mode}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <div className="flex items-center gap-1">
            <StatusBadge status={job.status} />
            {isRunning && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancel?.(job.job_id);
                }}
                className="p-1 rounded-md bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30 transition-colors cursor-pointer"
                title="Stop subagent"
                aria-label="Stop subagent"
              >
                <Square size={10} fill="currentColor" />
              </button>
            )}
            <ChevronDown
              size={13}
              className={`text-neutral-500 transition-transform duration-150 ${
                expanded ? "rotate-180" : ""
              }`}
            />
          </div>

          {isOtherChat && job.thread_id && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectThread?.(job.thread_id);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium text-neutral-300 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 transition-colors cursor-pointer"
              title="Go to main chat"
            >
              <MessageSquare size={10} />
              <span>Main Chat</span>
            </button>
          )}
        </div>
      </div>

      {isRunning && latestEvent && (
        <div className="flex items-center gap-2 px-3 py-1.5 bg-black/30 border-t border-white/[0.05] text-[10px] text-amber-300 font-mono">
          <Terminal size={10} className="shrink-0 text-amber-400" />
          <span className="truncate flex-1">{latestEvent}</span>
        </div>
      )}

      {expanded && (
        <div className="border-t border-white/[0.06] bg-black/20 p-3 space-y-2.5 text-xs">
          {events.length > 0 && (
            <div>
              <div className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider mb-1 flex items-center gap-1">
                <Clock size={10} />
                <span>Execution Steps ({events.length})</span>
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto custom-scrollbar pr-1 text-[10px] font-mono">
                {events.map((evt, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-1.5 text-neutral-400 bg-white/[0.02] px-2 py-1 rounded border border-white/[0.03]"
                  >
                    <span className="text-neutral-600 shrink-0 select-none">
                      {idx + 1}.
                    </span>
                    <span className="break-words">{evt.message || String(evt)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(job.result || job.error) && (
            <div>
              <div className="text-[10px] font-semibold text-neutral-500 uppercase tracking-wider mb-1">
                {job.error ? "Error" : "Outcome"}
              </div>
              <div
                className={`p-2 rounded-lg border text-[11px] leading-relaxed ${
                  job.error
                    ? "bg-red-500/5 border-red-500/20 text-red-300"
                    : "bg-white/[0.02] border-white/[0.05] text-neutral-300"
                }`}
              >
                <MarkdownMessage content={job.error || job.result} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

SwarmJobCard.displayName = "SwarmJobCard";

const SwarmSubchatCard = memo(({ subchat, isOtherChat, onOpenSubchat, onSelectThread, onCancelSubchat }) => {
  const isRunning = subchat.subagent_status === "running";
  const displayType = subchat.subagent_type
    ? String(subchat.subagent_type).replace(/_/g, " ")
    : "Subagent";

  return (
    <div className="rounded-xl border border-white/[0.07] bg-neutral-900/60 p-3 transition-colors hover:border-white/[0.12]">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="relative shrink-0 mt-0.5">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center border text-xs font-semibold ${
                isRunning
                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                  : subchat.subagent_status === "failed"
                  ? "bg-red-500/10 text-red-400 border-red-500/30"
                  : "bg-neutral-800 text-neutral-300 border-neutral-700"
              }`}
            >
              {displayType.trim().charAt(0).toUpperCase() || "S"}
            </div>
            {isRunning && (
              <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-neutral-200 capitalize truncate">
                {displayType}
              </span>
            </div>
            <p className="text-[11px] text-neutral-400 truncate mt-0.5">
              {subchat.title || "Subagent task"}
            </p>
            {isOtherChat && subchat.parent_title && (
              <p className="text-[10px] text-neutral-500 truncate mt-0.5">
                From: {subchat.parent_title}
              </p>
            )}
            <div className="flex items-center gap-2 mt-1 text-[10px] text-neutral-500">
              <span>{formatRelativeTime(subchat.updated_at || subchat.created_at)}</span>
              {typeof subchat.message_count === "number" && (
                <span>{subchat.message_count} msgs</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1.5 shrink-0">
          <div className="flex items-center gap-1">
            <StatusBadge status={subchat.subagent_status} />
            {isRunning && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelSubchat?.(subchat.id);
                }}
                className="p-1 rounded-md bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30 transition-colors cursor-pointer"
                title="Stop subagent"
                aria-label="Stop subagent"
              >
                <Square size={10} fill="currentColor" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1">
            {isOtherChat && subchat.parent_thread_id && (
              <button
                type="button"
                onClick={() => onSelectThread?.(subchat.parent_thread_id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium text-neutral-300 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 transition-colors cursor-pointer"
                title="Go to main chat"
              >
                <MessageSquare size={10} />
                <span>Main</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onOpenSubchat?.(
                  subchat.id,
                  subchat.parent_thread_id,
                  subchat.title || displayType,
                  subchat.subagent_type
                )
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 transition-colors cursor-pointer"
              title="Open subagent chat"
            >
              <ExternalLink size={10} />
              <span>Subagent</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

SwarmSubchatCard.displayName = "SwarmSubchatCard";

function sortRunningFirst(items, isRunningFn) {
  return [...items].sort((a, b) => {
    const aRun = isRunningFn(a) ? 0 : 1;
    const bRun = isRunningFn(b) ? 0 : 1;
    return aRun - bRun;
  });
}

export function SwarmPanel({
  currentThreadId = null,
  jobs = [],
  subchats = [],
  runningCount = 0,
  isRefreshing = false,
  onRefresh,
  onCancelJob,
  onCancelSubchat,
  onOpenSubchat,
  onSelectThread,
  onClose,
}) {
  const isJobRunning = (j) => j.status === "running" || j.status === "queued";
  const isSubchatRunning = (s) => s.subagent_status === "running";

  const thisChatJobs = sortRunningFirst(
    jobs.filter((j) => currentThreadId && j.thread_id === currentThreadId),
    isJobRunning
  );
  const otherChatJobs = sortRunningFirst(
    jobs.filter((j) => !currentThreadId || j.thread_id !== currentThreadId),
    isJobRunning
  );

  const thisChatSubchats = sortRunningFirst(
    subchats.filter((s) => currentThreadId && s.parent_thread_id === currentThreadId),
    isSubchatRunning
  );
  const otherChatSubchats = sortRunningFirst(
    subchats.filter((s) => !currentThreadId || s.parent_thread_id !== currentThreadId),
    isSubchatRunning
  );

  const hasThisChat = thisChatJobs.length > 0 || thisChatSubchats.length > 0;
  const hasOtherChat = otherChatJobs.length > 0 || otherChatSubchats.length > 0;
  const hasAny = hasThisChat || hasOtherChat;

  return (
    <div className="h-full w-full flex flex-col bg-neutral-950 text-neutral-100 select-none">
      {/* Panel Header */}
      <div className="h-11 flex items-center justify-between px-3.5 bg-neutral-900/90 border-b border-neutral-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Network size={15} className={runningCount > 0 ? "text-emerald-400" : "text-neutral-400"} />
          <span className="text-xs font-semibold text-neutral-200 tracking-tight">
            Swarm
          </span>
          {runningCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              {runningCount} running
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-neutral-800 text-neutral-500 border border-neutral-700/60">
              Idle
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 transition-colors cursor-pointer"
            title="Refresh background subagents"
          >
            <RefreshCw size={13} className={isRefreshing ? "animate-spin text-emerald-400" : ""} />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 transition-colors cursor-pointer"
            title="Close Swarm panel"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Subagent List */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-4">
        {!hasAny ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-4">
            <div className="w-10 h-10 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-500 mb-3">
              <Network size={18} />
            </div>
            <p className="text-xs font-medium text-neutral-300">
              No subagent activity yet
            </p>
            <p className="text-[11px] text-neutral-500 mt-1 max-w-[220px] leading-relaxed">
              When Rie-AI delegates tasks to background subagents, they will appear here in real time.
            </p>
          </div>
        ) : (
          <>
            {hasThisChat && (
              <section className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 px-0.5">
                  This Chat ({thisChatJobs.length + thisChatSubchats.length})
                </div>
                <div className="space-y-2">
                  {thisChatJobs.map((job) => (
                    <SwarmJobCard
                      key={`job-${job.job_id}`}
                      job={job}
                      isOtherChat={false}
                      onCancel={onCancelJob}
                      onSelectThread={onSelectThread}
                    />
                  ))}
                  {thisChatSubchats.map((subchat) => (
                    <SwarmSubchatCard
                      key={`subchat-${subchat.id}`}
                      subchat={subchat}
                      isOtherChat={false}
                      onOpenSubchat={onOpenSubchat}
                      onSelectThread={onSelectThread}
                      onCancelSubchat={onCancelSubchat}
                    />
                  ))}
                </div>
              </section>
            )}

            {hasOtherChat && (
              <section className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 px-0.5">
                  Other Chats ({otherChatJobs.length + otherChatSubchats.length})
                </div>
                <div className="space-y-2">
                  {otherChatJobs.map((job) => (
                    <SwarmJobCard
                      key={`job-${job.job_id}`}
                      job={job}
                      isOtherChat={true}
                      onCancel={onCancelJob}
                      onSelectThread={onSelectThread}
                    />
                  ))}
                  {otherChatSubchats.map((subchat) => (
                    <SwarmSubchatCard
                      key={`subchat-${subchat.id}`}
                      subchat={subchat}
                      isOtherChat={true}
                      onOpenSubchat={onOpenSubchat}
                      onSelectThread={onSelectThread}
                      onCancelSubchat={onCancelSubchat}
                    />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
