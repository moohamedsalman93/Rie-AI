import { AgentActivity } from "./AgentActivity";
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo, memo } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Wrench, ChevronDown, ChevronUp, MessageSquare, Info } from "./common/icons";
import { MarkdownMessage } from "./MarkdownMessage";
import { TodoPlan, parseTodoContent } from "./TodoPlan";
import { useChatStore } from "../stores/useChatStore";

const HOVER_DELAY_MS = 120;


function formatToolName(name) {
  if (!name) return "tool";
  const raw = String(name);

  if (raw === "run_terminal_command") return "Ran terminal command";
  if (raw === "list_directory") return "Listed directory";
  if (raw === "view_file") return "Viewed file";
  if (raw === "write_file") return "Wrote to file";
  if (raw === "delete_file") return "Deleted file";
  if (raw === "grep_search") return "Searched codebase";
  if (raw === "web_search") return "Searched the web";
  if (raw === "fetch_web_page") return "Fetched web page";
  if (raw === "python_eval") return "Executed Python script";
  if (raw === "take_screenshot") return "Took screenshot";
  if (raw === "view_screen") return "Captured screen content";
  if (raw === "write_todos") return "Updated plan todos";
  if (raw === "browser_subagent") return "Ran browser subagent";
  if (raw === "add_knowledge") return "Saved to knowledge base";
  if (raw === "search_knowledge") return "Searched knowledge base";

  return raw.replace(/_/g, " ");
}

export const ToolChip = memo(({ name, content, tooltipPlacement = "bottom" }) => {
  const [showPopup, setShowPopup] = useState(false);
  const triggerRef = useRef(null);
  const popupRef = useRef(null);
  const [popupPos, setPopupPos] = useState({ top: 0, left: 0 });

  const updatePopupPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const isTop = tooltipPlacement === "top";
    const popupHeight = popupRef.current?.offsetHeight || 180;
    const newTop = Math.round(isTop ? Math.max(10, r.top - popupHeight - 8) : Math.min(window.innerHeight - popupHeight - 10, r.bottom + 4));
    const newLeft = Math.round(Math.max(10, Math.min(r.left, window.innerWidth - 340)));

    setPopupPos((prev) => {
      if (prev.top === newTop && prev.left === newLeft) return prev;
      return { top: newTop, left: newLeft };
    });
  }, [tooltipPlacement]);

  const togglePopup = useCallback((e) => {
    e?.stopPropagation();
    setShowPopup((prev) => {
      const nextState = !prev;
      if (nextState && triggerRef.current) {
        const r = triggerRef.current.getBoundingClientRect();
        const isTop = tooltipPlacement === "top";
        const initialTop = Math.round(isTop ? Math.max(10, r.top - 180) : Math.min(window.innerHeight - 190, r.bottom + 4));
        const initialLeft = Math.round(Math.max(10, Math.min(r.left, window.innerWidth - 340)));
        setPopupPos({ top: initialTop, left: initialLeft });
      }
      return nextState;
    });
  }, [tooltipPlacement]);

  useEffect(() => {
    if (!showPopup) return;
    updatePopupPosition();

    const handleClickOutside = (e) => {
      if (
        popupRef.current &&
        !popupRef.current.contains(e.target) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target)
      ) {
        setShowPopup(false);
      }
    };

    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setShowPopup(false);
      }
    };

    const handleScrollOrResize = () => updatePopupPosition();

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [showPopup, updatePopupPosition]);

  const isWriteTodos = useMemo(() => {
    if (!name) return false;
    const lower = name.toLowerCase();
    return lower === "write_todos" || lower === "write todos";
  }, [name]);

  const todoItems = useMemo(() => isWriteTodos ? parseTodoContent(content) : null, [isWriteTodos, content]);

  const displayContent = useMemo(() => {
    if (!showPopup || !content || typeof content !== "string") return "";
    if (content.length > 2500) {
      return content.slice(0, 2500) + "\n\n... *(output truncated for tooltip preview)*";
    }
    return content;
  }, [content, showPopup]);

  if (todoItems) return todoItems.length ? <TodoPlan items={todoItems} /> : null;

  const popupNode = (
    <AnimatePresence>
      {showPopup && (
        <motion.div
          ref={popupRef}
          initial={{ opacity: 0, y: tooltipPlacement === "top" ? 4 : -4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: tooltipPlacement === "top" ? 4 : -4, scale: 0.96 }}
          transition={{ duration: 0.12 }}
          style={{
            top: popupPos.top,
            left: popupPos.left,
          }}
          className="fixed z-[1000] min-w-[200px] max-w-[320px] rounded-lg bg-neutral-900 border border-neutral-700 shadow-xl p-3 text-xs text-neutral-300 custom-scrollbar max-h-64 overflow-y-auto pointer-events-auto"
        >
          <MarkdownMessage content={displayContent} />
        </motion.div>
      )}
    </AnimatePresence>
  );

    return (
        <div className="inline-flex flex-col my-0.5">
            <button
                type="button"
                ref={triggerRef}
                onClick={togglePopup}
                className="group inline-flex items-center gap-1.5 cursor-pointer select-none text-left focus:outline-none"
            >
                <Wrench
                    size={10}
                    className="shrink-0 text-neutral-500/70 group-hover:text-neutral-300 transition-colors"
                />
                <span className="text-[10px] font-medium text-neutral-500/70 group-hover:text-neutral-300 transition-colors tracking-wide truncate">
                    {formatToolName(name)}
                </span>
                <span className="flex shrink-0 text-neutral-500/60 group-hover:text-neutral-200 transition-colors">
                    <Info size={10} />
                </span>
            </button>

      {showPopup && typeof document !== "undefined" ? createPortal(popupNode, document.body) : null}
    </div>
  );
});

ToolChip.displayName = "ToolChip";

export const SubAgentActivity = memo(({ block, onOpenSubchat }) => {
  const displayName = String(block.name || "subagent").replace(/_/g, " ");
  const { openSubchat, activeThreadId } = useChatStore();

  const subchatId = block.subchatId || (block.id ? (String(block.id).startsWith("subchat_") ? block.id : `subchat_${block.id}`) : null);

  const handleOpen = useCallback((e) => {
    e?.stopPropagation();
    if (!subchatId) return;
    if (onOpenSubchat) {
      onOpenSubchat(subchatId, activeThreadId, displayName, block.name);
    } else if (openSubchat) {
      openSubchat(subchatId, activeThreadId, displayName, block.name);
    }
  }, [subchatId, onOpenSubchat, openSubchat, activeThreadId, displayName, block.name]);

  return (
    <div className="my-1.5">
      <AgentActivity task={block.description} role={displayName} status={block.status}
        image={block.image} result={block.result} error={block.error} />
      {subchatId && (
        <button type="button" onClick={handleOpen}
          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs text-emerald-400 hover:underline">
          <MessageSquare size={12} /> Open conversation
        </button>
      )}
    </div>
  );
});

SubAgentActivity.displayName = "SubAgentActivity";

export const ToolCallGroup = memo(({ blocks, tooltipPlacement = "bottom" }) => {
  const [isExpanded, setIsExpanded] = useState(false);

  if (!blocks || blocks.length === 0) return null;

    if (blocks.length < 3) {
        return (
            <div className="flex flex-col gap-0.5 my-0.5">
                {blocks.map((block, idx) => (
                    <ToolChip
                        key={idx}
                        name={block.name}
                        content={block.text}
                        tooltipPlacement={tooltipPlacement}
                    />
                ))}
            </div>
        );
    }

    const count = blocks.length;
    const label = `Ran ${count} ${count === 1 ? "tool" : "tools"}`;

    return (
        <div className="my-1.5 w-full">
            <button
                type="button"
                onClick={() => setIsExpanded((prev) => !prev)}
                className="group inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-neutral-200 transition-colors select-none py-0.5 cursor-pointer focus:outline-none"
            >
                <Wrench
                    size={12}
                    className="text-neutral-500 group-hover:text-neutral-300 transition-colors shrink-0"
                />
                <span className="text-[11px] font-medium tracking-wide">
                    {label}
                </span>
                <span className="text-neutral-500 group-hover:text-neutral-300 transition-colors shrink-0">
                    {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </span>
            </button>

            {isExpanded && (
                <div className="mt-1 ml-1 pl-3 border-l border-neutral-800 flex flex-col gap-1 py-0.5">
                    {blocks.map((block, idx) => (
                        <ToolChip
                            key={idx}
                            name={block.name}
                            content={block.text}
                            tooltipPlacement={tooltipPlacement}
                        />
                    ))}
                </div>
            )}
        </div>
    );
});

ToolCallGroup.displayName = "ToolCallGroup";
