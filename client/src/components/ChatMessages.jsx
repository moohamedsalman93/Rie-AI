import React, { memo } from "react";
import { motion } from "framer-motion";
import { GitBranch, Info, RotateCw, Search, CalendarDays, PenLine, Hammer } from 'lucide-react';
import { MarkdownMessage } from "./MarkdownMessage";
import { ToolChip, ToolCallGroup, SubAgentActivity } from "./ToolChip";
import { HITLApproval } from "./HITLApproval";
import { LinkPreview } from "./LinkPreview";
import { KnowledgeChatBanner } from "./KnowledgeAttachmentChips";
import { ThinkingBlock } from "./ThinkingBlock";
import { QuestionBlock } from "./QuestionBlock";
import { CustomUiContainer } from "./custom_ui/CustomUiContainer";
import VoiceToolActivity from "./VoiceToolActivity";
import VoiceSubAgentActivity from "./VoiceSubAgentActivity";

function renderMessageBlocks(blocks, tooltipPlacement, isStreaming, onAnswerQuestion, onCancelSubAgent, onSend, onOpenSubchat) {
  if (!blocks || blocks.length === 0) return null;

  const elements = [];
  let currentToolGroup = [];

  const flushToolGroup = () => {
    if (currentToolGroup.length > 0) {
      const group = [...currentToolGroup];
      elements.push(
        <ToolCallGroup
          key={`tool-group-${elements.length}`}
          blocks={group}
          tooltipPlacement={tooltipPlacement}
        />
      );
      currentToolGroup = [];
    }
  };

  blocks.forEach((block, idx) => {
    if (block.type === "tool") {
      currentToolGroup.push(block);
    } else if (block.type === "voice_tool") {
      flushToolGroup();
      elements.push(<VoiceToolActivity key={block.id} item={block} />);
    } else if (block.type === "voice_subagent") {
      flushToolGroup();
      elements.push(
        <VoiceSubAgentActivity
          key={block.id || `voice-subagent-${idx}`}
          block={block}
          onCancel={onCancelSubAgent}
        />
      );
    } else if (block.type === "subagent") {
      flushToolGroup();
      elements.push(<SubAgentActivity key={block.id || `subagent-${idx}`} block={block} onOpenSubchat={onOpenSubchat} />);
    } else if (block.type === "thought") {
      flushToolGroup();
      elements.push(
        <ThinkingBlock
          key={`thought-${idx}`}
          block={block}
          isStreaming={isStreaming && block.isThinking}
        />
      );
    } else if (block.type === "question" || block.type === "ask_question") {
      flushToolGroup();
      elements.push(
        <QuestionBlock
          key={block.id || `question-${idx}`}
          block={block}
          onAnswer={(answerText, rawAnswers) => {
            onAnswerQuestion?.(block.id, answerText, rawAnswers);
          }}
          disabled={isStreaming}
        />
      );
    } else if (block.type === "custom_ui") {
      flushToolGroup();
      elements.push(
        <CustomUiContainer
          key={block.id || `custom-ui-${idx}`}
          data={block.data}
          code={block.raw}
          type={block.uiType || "ui"}
          isStreaming={isStreaming}
          onSend={onSend}
        />
      );
    } else {
      flushToolGroup();
      elements.push(
        <div key={`text-${idx}`}>
          <MarkdownMessage
            content={block.text}
            isStreaming={isStreaming}
            onSend={onSend}
          />
        </div>
      );
    }
  });

  flushToolGroup();
  return elements;
}

function ChatMessagesImpl({
  messages,
  isLoading,
  streamingBotMessageId,
  messagesEndRef,
  pendingAction,
  onActionDecision,
  onDeleteMessage,
  onSend,
  onAnswerQuestion,
  onOpenInNewChat,
  activeFriendMeta = null,
  attachedKnowledge = [],
  retryStatus = null,
  isVoiceActive = false,
  onCancelSubAgent,
  onOpenSubchat,
  setInput,
  textareaRef,
}) {
  const handleQuickAction = (text) => {
    if (setInput) {
      setInput(text);
    }
    if (textareaRef?.current) {
      textareaRef.current.focus();
      setTimeout(() => {
        if (textareaRef?.current) {
          textareaRef.current.focus();
          const len = textareaRef.current.value?.length ?? text.length;
          textareaRef.current.setSelectionRange?.(len, len);
        }
      }, 0);
    }
  };
  const botReplyCount = messages.filter(
    (msg) => msg.from === "bot" && ((msg.blocks && msg.blocks.length > 0) || (msg.text && msg.text.trim()))
  ).length;
  const toolTooltipPlacement = botReplyCount <= 2 ? "bottom" : "top";
  const hasStreamingContent = messages.some((msg) => {
    if (msg.from !== "bot" || msg.id !== streamingBotMessageId) return false;
    const hasActiveBlocks = (msg.blocks || []).some(
      (block) =>
        (block.type === "text" && block.text && block.text.trim()) ||
        (block.type === "thought" && block.text && block.text.trim()) ||
        block.type === "tool" ||
        block.type === "subagent"
    );
    return hasActiveBlocks || (msg.text && msg.text.trim());
  });
  const shouldShowThinkingShimmer = Boolean((isLoading && !hasStreamingContent) || retryStatus?.message);

  return (
    <main
      className={`custom-scrollbar pt-12 px-3.5 ${isVoiceActive ? "pb-4" : "pb-20"} flex flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden py-4 min-h-0`}
      style={{
        backgroundColor: `rgba(0, 0, 0, var(--floating-chat-opacity, 0.7))`
      }}
    >
      {activeFriendMeta?.isFriendChat && (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100">
          <div className="font-semibold">Connected Peer: {activeFriendMeta.deviceName || activeFriendMeta.friendName || "Peer"}</div>
          <div className="text-emerald-200/80">AI Mediated Session · Rie queries {activeFriendMeta.deviceName || activeFriendMeta.friendName || "peer"} as an intermediary.</div>
        </div>
      )}
      <KnowledgeChatBanner attachedKnowledge={attachedKnowledge} />
      {(!messages || messages.length === 0) && (
        isVoiceActive ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3 }}
            className="flex-1 flex flex-col items-center justify-center text-center p-6 select-none pointer-events-none my-auto"
          >
            <h2 className="text-base font-bold text-white/90 mb-1.5 tracking-wide">
              Your voice, in this chat
            </h2>
            <p className="text-xs text-neutral-400 max-w-[240px] leading-relaxed">
              Your conversation and tool activity will appear here.
            </p>
          </motion.div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center my-auto py-2 w-full max-w-sm mx-auto">
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex flex-col items-center text-center mb-4 space-y-1.5 select-none"
            >
              <h2 className="text-lg font-bold text-white font-sans tracking-tight">
                How can I help you today?
              </h2>
              <p className="text-xs text-neutral-400/90 max-w-[270px] leading-relaxed">
                Select a quick action below or ask Rie-AI to schedule, search, write, or build.
              </p>
            </motion.div>

            {/* 4 Scenario Cards */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.05 }}
              className="grid grid-cols-2 gap-2 w-full px-1"
            >
              <button
                type="button"
                onClick={() => handleQuickAction("Search the web or research a topic")}
                className="group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-teal-500/30 transition-all duration-200 cursor-pointer text-left flex items-center gap-2.5 p-2.5 shadow-md hover:shadow-teal-500/10 hover:-translate-y-0.5 active:scale-[0.98]"
              >
                <div className="w-7 h-7 rounded-full bg-teal-950/80 border border-teal-500/40 text-teal-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                  <Search size={15} />
                </div>
                <span className="text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-tight font-sans truncate">
                  Search Web
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleQuickAction("Schedule a task or set a reminder")}
                className="group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-purple-500/30 transition-all duration-200 cursor-pointer text-left flex items-center gap-2.5 p-2.5 shadow-md hover:shadow-purple-500/10 hover:-translate-y-0.5 active:scale-[0.98]"
              >
                <div className="w-7 h-7 rounded-full bg-purple-950/80 border border-purple-500/40 text-purple-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                  <CalendarDays size={15} />
                </div>
                <span className="text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-tight font-sans truncate">
                  Schedule Tasks
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleQuickAction("Draft an article, email, or summary")}
                className="group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-emerald-500/30 transition-all duration-200 cursor-pointer text-left flex items-center gap-2.5 p-2.5 shadow-md hover:shadow-emerald-500/10 hover:-translate-y-0.5 active:scale-[0.98]"
              >
                <div className="w-7 h-7 rounded-full bg-emerald-950/80 border border-emerald-500/40 text-emerald-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                  <PenLine size={15} />
                </div>
                <span className="text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-tight font-sans truncate">
                  Draft Content
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleQuickAction("Build a feature, tool, or script")}
                className="group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-amber-500/30 transition-all duration-200 cursor-pointer text-left flex items-center gap-2.5 p-2.5 shadow-md hover:shadow-amber-500/10 hover:-translate-y-0.5 active:scale-[0.98]"
              >
                <div className="w-7 h-7 rounded-full bg-amber-950/80 border border-amber-500/40 text-amber-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                  <Hammer size={15} />
                </div>
                <span className="text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-tight font-sans truncate">
                  Build Apps
                </span>
              </button>
            </motion.div>
          </div>
        )
      )}
      {messages.map((m, messageIndex) => {
        // Skip empty bot messages that haven't started streaming blocks yet,
        // UNLESS they are the last message and have a pendingAction (HITL).
        const isLastBotMessage = m.from === "bot" && m.id === messages[messages.length - 1].id;
        if (m.from === "bot" && (!m.blocks || m.blocks.length === 0) && (!m.text || !m.text.trim())) {
          if (!(pendingAction && isLastBotMessage)) {
            return null;
          }
        }

        return (
          <div
            key={`${m.id || "message"}-${messageIndex}`}
            style={messageIndex < messages.length - 8 ? { contentVisibility: "auto", containIntrinsicSize: "auto 120px" } : undefined}
            className={`flex flex-col ${m.from === "user" ? "items-end" : "items-start"} w-full group`}
          >
            <div className={`flex items-end gap-2 min-w-0 max-w-[95%] ${m.from === 'user' ? 'justify-end' : ''}`}>
              {m.from === 'user' && (
                <div className="flex items-center gap-1.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity mb-2">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenInNewChat?.(m);
                    }}
                    className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 transition-colors"
                    title="Branch to new chat with history"
                  >
                    <GitBranch size={14} />
                  </button>
                  {m.error && (
                    <>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteMessage(m.id);
                          onSend(m.text, false, m.image_url);
                        }}
                        className="p-1.5 rounded-lg text-red-400 hover:bg-neutral-800 transition-colors"
                        title="Retry"
                      >
                        <RotateCw size={14} />
                      </button>
                      <div className="relative group/info">
                        <div className="p-1.5 text-red-500 cursor-help">
                          <Info size={14} />
                        </div>
                        <div className="absolute right-full mr-2 top-1/2 -translate-y-1/2 w-48 p-2.5 bg-neutral-900 border border-red-500/30 rounded-lg text-xs text-red-200 opacity-0 group-hover/info:opacity-100 transition-opacity pointer-events-none z-10 shadow-xl backdrop-blur-sm break-all">
                          {m.errorMessage}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
              <div className={`min-w-0 max-w-full break-words overflow-x-hidden shadow-sm transition-all ${m.from === "user"
                ? `rounded-2xl rounded-br-sm px-4 py-2.5 text-[13.5px] leading-relaxed ${m.error
                  ? 'border border-red-500/40 bg-red-950/25 text-red-100'
                  : 'bg-neutral-800/90 text-neutral-100 border border-neutral-700/60 shadow-neutral-950/20 backdrop-blur-sm'
                }`
                : `rounded-2xl rounded-tl-sm px-4 py-2.5 text-[13.5px] leading-relaxed bg-neutral-900/70 text-neutral-100 border border-neutral-800/80 shadow-neutral-950/20 backdrop-blur-sm`
                }`}>
                {m.image_url && (
                  <div className="mb-2 overflow-hidden rounded-lg">
                    <img src={m.image_url} alt="Attached" className="max-h-60 w-full object-cover" />
                  </div>
                )}
                {m.url_previews?.length > 0 && (
                  <LinkPreview previews={m.url_previews} />
                )}
                {m.clipboard && (
                  <div className="mb-2 rounded-lg bg-blue-500/10 border border-blue-500/20 p-2.5">
                    <div className="flex items-center gap-2 mb-1.5 opacity-80">
                      <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-blue-400">
                        <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
                        <circle cx="9" cy="9" r="2" />
                      </svg>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-400">Clipboard</span>
                    </div>
                    <p className="text-[11px] text-neutral-300 line-clamp-4 leading-relaxed font-mono italic">
                      {m.clipboard}
                    </p>
                  </div>
                )}
                {m.from === "bot" ? (
                  <div className="flex flex-col gap-2">
                    {renderMessageBlocks(
                      m.blocks || [{ type: "text", text: m.text }],
                      toolTooltipPlacement,
                      Boolean(m.isPartial) || (isLoading && m.id === streamingBotMessageId),
                      onAnswerQuestion || ((_id, text) => onSend(text)),
                      onCancelSubAgent,
                      onSend,
                      onOpenSubchat
                    )}
                    {pendingAction && m.id === messages[messages.length - 1].id && m.from === "bot" && (
                      <HITLApproval
                        hitl={pendingAction}
                        onDecision={onActionDecision}
                      />
                    )}
                  </div>
                ) : (
                  m.text
                )}
              </div>
            </div>
            <span className={`mt-1 px-1 text-[10px] font-medium tracking-wide select-none ${m.error ? 'text-red-400' : 'text-neutral-500'}`}>
              {m.from === "user" ? "You" : "Assistant"} {m.error && '• Failed'}
            </span>
          </div>
        );
      })}
      {shouldShowThinkingShimmer && (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2.5 text-neutral-400 py-1.5 px-1 select-none"
        >
          {retryStatus?.message ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-neutral-400 font-medium">
              <RotateCw size={12} className="animate-spin text-neutral-400 shrink-0" />
              <span>{retryStatus.message}</span>
            </span>
          ) : (
            <>
              <span className="flex gap-1 items-center shrink-0">
                <span className="h-1.5 w-1.5 rounded-full bg-neutral-400 animate-pulse" />
                <span className="h-1.5 w-1.5 rounded-full bg-neutral-400 animate-pulse [animation-delay:200ms]" />
                <span className="h-1.5 w-1.5 rounded-full bg-neutral-400 animate-pulse [animation-delay:400ms]" />
              </span>
              <span className="text-[12px] text-neutral-500 font-medium">Thinking...</span>
            </>
          )}
        </motion.div>
      )}
      <div ref={messagesEndRef} />
    </main>
  );
}

export const ChatMessages = memo(ChatMessagesImpl);
ChatMessages.displayName = "ChatMessages";

