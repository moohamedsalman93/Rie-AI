import React from "react";
import { Network, RefreshCw, X } from "./common/icons";
import { AgentActivity } from "./AgentActivity";

const link = "text-xs font-medium text-emerald-400 hover:underline";

function SwarmJobCard({ job, isOtherChat, onCancel, onSelectThread }) {
  return (
    <div>
      <AgentActivity {...job} onStop={onCancel && (() => onCancel(job.job_id))} />
      {isOtherChat && job.thread_id && (
        <button type="button" className={link} onClick={() => onSelectThread?.(job.thread_id)}>Main Chat</button>
      )}
    </div>
  );
}

function SwarmSubchatCard({ subchat, isOtherChat, onOpenSubchat, onSelectThread, onCancelSubchat }) {
  const role = subchat.subagent_type?.replace(/_/g, " ") || "Agent";
  return (
    <div>
      <AgentActivity task={subchat.title} role={role} status={subchat.subagent_status}
        onStop={onCancelSubchat && (() => onCancelSubchat(subchat.id))}>
        {subchat.message_count != null && <p>{subchat.message_count} messages</p>}
      </AgentActivity>
      <div className="flex items-center gap-3 px-3 py-1">
        <button type="button" className={link} onClick={() => onOpenSubchat?.(
          subchat.id, subchat.parent_thread_id, subchat.title || role, subchat.subagent_type
        )}>Open conversation</button>
        {isOtherChat && subchat.parent_thread_id && (
          <button type="button" className="min-w-0 truncate text-[11px] text-neutral-400 hover:text-neutral-100"
            onClick={() => onSelectThread?.(subchat.parent_thread_id)}>
            {subchat.parent_title ? "From: " + subchat.parent_title : "Main chat"}
          </button>
        )}
      </div>
    </div>
  );
}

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
            Agents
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
            title="Close agents panel"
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
              No agent activity yet
            </p>
            <p className="text-[11px] text-neutral-500 mt-1 max-w-[220px] leading-relaxed">
              Tasks Rie delegates will appear here as they start.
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
