import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Upload, Monitor, Folder, Clipboard, BookOpen } from "./common/icons";

/**
 * Unified AttachmentPopover component used across Floating and Normal workspace modes.
 * Provides access to Upload File, Current Screen, Project Path, Clipboard, and Custom Knowledge.
 */
export function AttachmentPopover({
  isOpen,
  onClose,
  triggerRef,
  onFileUpload,
  onCaptureScreen,
  onPickProjectPath,
  onAttachClipboard,
  onOpenCustomKnowledge,
  className = "absolute bottom-full left-0 mb-2 z-50",
}) {
  const popoverRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event) {
      // Don't close if clicking inside the popover or on the trigger button (which toggles it)
      if (
        (popoverRef.current && popoverRef.current.contains(event.target)) ||
        (triggerRef?.current && triggerRef.current.contains(event.target))
      ) {
        return;
      }
      onClose?.();
    }

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onClose?.();
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose, triggerRef]);

  if (!isOpen) return null;

  return (
    <motion.div
      ref={popoverRef}
      initial={{ opacity: 0, scale: 0.95, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, y: 8 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      className={`${className} w-52 rounded-2xl border border-white/10 bg-neutral-900/95 p-1.5 shadow-2xl backdrop-blur-xl`}
    >
      {/* 1. Upload File */}
      <button
        type="button"
        onClick={() => {
          onClose?.();
          onFileUpload?.();
        }}
        className="flex w-full items-center gap-3 rounded-xl py-1.5 px-2 text-sm text-neutral-300 transition-all hover:bg-white/5 hover:text-white group"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400 group-hover:bg-blue-500/20 transition-colors">
          <Upload size={16} />
        </div>
        <div className="flex flex-col items-start translate-y-[0.5px]">
          <span className="font-medium text-[13px]">Upload File</span>
        </div>
      </button>

      {/* 2. Current Screen */}
      <button
        type="button"
        onClick={() => {
          onClose?.();
          onCaptureScreen?.();
        }}
        className="flex w-full items-center gap-3 rounded-xl py-1.5 px-2 text-sm text-neutral-300 transition-all hover:bg-white/5 hover:text-white group"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400 group-hover:bg-emerald-500/20 transition-colors">
          <Monitor size={16} />
        </div>
        <div className="flex flex-col items-start translate-y-[0.5px]">
          <span className="font-medium text-[13px]">Current Screen</span>
        </div>
      </button>

      {/* 3. Project Path */}
      <button
        type="button"
        onClick={() => {
          onClose?.();
          onPickProjectPath?.();
        }}
        className="flex w-full items-center gap-3 rounded-xl py-1.5 px-2 text-sm text-neutral-300 transition-all hover:bg-white/5 hover:text-white group"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/10 text-amber-400 group-hover:bg-amber-500/20 transition-colors">
          <Folder size={16} />
        </div>
        <div className="flex flex-col items-start translate-y-[0.5px]">
          <span className="font-medium text-[13px]">Project Path</span>
        </div>
      </button>

      {/* 4. Clipboard */}
      <button
        type="button"
        onClick={() => {
          onClose?.();
          onAttachClipboard?.();
        }}
        className="flex w-full items-center gap-3 rounded-xl py-1.5 px-2 text-sm text-neutral-300 transition-all hover:bg-white/5 hover:text-white group"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-pink-500/10 text-pink-400 group-hover:bg-pink-500/20 transition-colors">
          <Clipboard size={16} />
        </div>
        <div className="flex flex-col items-start translate-y-[0.5px]">
          <span className="font-medium text-[13px]">Clipboard</span>
        </div>
      </button>

      {/* 5. Custom Knowledge */}
      <button
        type="button"
        onClick={() => {
          onClose?.();
          onOpenCustomKnowledge?.();
        }}
        className="flex w-full items-center gap-3 rounded-xl py-1.5 px-2 text-sm text-neutral-300 transition-all hover:bg-white/5 hover:text-white group"
      >
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/10 text-violet-400 group-hover:bg-violet-500/20 transition-colors">
          <BookOpen size={16} />
        </div>
        <div className="flex flex-col items-start translate-y-[0.5px]">
          <span className="font-medium text-[13px]">Custom Knowledge</span>
        </div>
      </button>
    </motion.div>
  );
}
