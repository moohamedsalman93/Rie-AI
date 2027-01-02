import { TodoPlan } from "./TodoPlan";
import { motion, AnimatePresence } from "framer-motion";
import { useState, useRef } from "react";
import { Mic, Upload, X, Monitor, Folder, Clipboard, Plus, FileText, Paperclip, Square, Send } from "./common/icons";
import { KnowledgeAttachmentChips } from "./KnowledgeAttachmentChips";
import { KnowledgePickerModal } from "./KnowledgePickerModal";
import { AttachmentPopover } from "./AttachmentPopover";
import VoiceControls from "./VoiceControls";

export function ChatInputArea({
  pinnedPlan,
  input,
  setInput,
  isLoading,
  onToggleLiveVoice,
  voiceControls = null,
  isCapturing,
  isAttachmentPopoverOpen,
  setIsAttachmentPopoverOpen,
  attachedImage,
  setAttachedImage,
  isScreenAttached,
  setIsScreenAttached,
  projectRoot,
  projectRootChip,
  setProjectRoot,
  setProjectRootChip,
  attachedClipboardText,
  setAttachedClipboardText,
  attachedFiles = [],
  onRemoveAttachedFile,
  onFileUpload,
  onCaptureScreen,
  onPickProjectPath,
  onAttachClipboard,
  onSend,
  onCancelRequest,
  textareaRef,
  isWindowDraggingFile,
  chatMode,
  attachedKnowledge = [],
  onAttachKnowledge,
  onDetachKnowledge,
  kioskOverlay = false,
  kioskSelection = null,
  onAddKioskSelection = null,
  onClearKioskSelection = null,
  provider,
  onSelectProvider,
  settings,
  onOpenSettings,
  onUpdateSetting,
}) {
  const [dragCounter, setDragCounter] = useState(0);
  const [isKnowledgePickerOpen, setIsKnowledgePickerOpen] = useState(false);
  const attachmentBtnRef = useRef(null);
  const isDragging = dragCounter > 0;
  const hasContent = Boolean(input?.trim() || attachedImage || isScreenAttached || attachedClipboardText || (attachedKnowledge && attachedKnowledge.length > 0) || (attachedFiles && attachedFiles.length > 0));

  const attachFile = (file) => {
    if (!file) return;
    if (file.type?.startsWith("image/")) {
      const reader = new FileReader();
      reader.onload = (re) => {
        setAttachedImage(re.target?.result || null);
      };
      reader.readAsDataURL(file);
    }
    // Non-image files are handled by the parent via processFile
  };

  if (voiceControls) {
    return <footer className="w-full shrink-0 bg-neutral-950/95 p-3 flex justify-center items-center">
      <VoiceControls {...voiceControls} />
    </footer>;
  }

  return (
    <footer
      onDragEnter={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!isLoading) setDragCounter(prev => prev + 1);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragCounter(prev => prev - 1);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragCounter(0);
        if (isLoading) return;
        const droppedFiles = e.dataTransfer.files;
        if (droppedFiles && droppedFiles.length > 0) {
          for (const file of droppedFiles) {
            attachFile(file);
          }
        }
      }}
      style={pinnedPlan ? { backgroundColor: "rgba(0, 0, 0, var(--floating-chat-opacity, 0.7))" } : undefined}
      className={pinnedPlan
        ? "relative w-full shrink-0 px-[calc(2.5%+0.5rem)] pb-3 z-10"
        : "w-[95%] absolute bottom-0 left-1/2 -translate-x-1/2 p-2 py-3 z-10"}
    >
      <AnimatePresence>
        {(isDragging || isWindowDraggingFile) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-[100] mb-2 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-500/50 bg-emerald-500/10 backdrop-blur-sm pointer-events-none"
          >
            <div className="flex flex-col items-center gap-2 text-emerald-400">
              <Upload size={18} />
              <span className="text-xs font-bold  tracking-wider">Drop files to attach</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <div className={pinnedPlan
        ? "flex flex-col gap-2 rounded-2xl border border-neutral-800 bg-neutral-900 p-1.5 pt-0 shadow-xl"
        : "flex flex-col gap-2"}>
        {pinnedPlan && <TodoPlan key={pinnedPlan.message.id} items={pinnedPlan.items} streaming={isLoading} attached />}
        <AnimatePresence>
          {attachedImage && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 10 }}
              className="relative self-start"
            >
              <div className="h-20 w-20 overflow-hidden rounded-xl border border-white/20 shadow-lg">
                <img src={attachedImage} alt="Preview" className="h-full w-full object-cover" />
              </div>
              <button
                onClick={() => setAttachedImage(null)}
                className="absolute -right-2 -top-2 rounded-full bg-red-500 p-1 text-white shadow-md hover:bg-red-600"
              >
                <X size={10} />
              </button>
            </motion.div>
          )}
          {isScreenAttached && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 10 }}
              className="relative self-start"
            >
              <div className="flex items-center gap-2 rounded-lg bg-emerald-500/20 border border-emerald-500/30 px-2.5 py-1.5 backdrop-blur-md">
                <div className="flex h-5 w-5 items-center justify-center rounded bg-emerald-500/20 text-emerald-400">
                  <Monitor size={12} />
                </div>
                <span className="text-xs font-semibold text-emerald-400">@current_screen</span>
                <button
                  onClick={() => setIsScreenAttached(false)}
                  className="ml-1 rounded-full p-0.5 text-emerald-400/60 hover:bg-emerald-500/20 hover:text-emerald-400 transition-colors"
                >
                  <X size={12} />
                </button>
              </div>
            </motion.div>
          )}
          {projectRoot && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 10 }}
              className="relative self-start"
            >
              <div className="flex items-center gap-2 rounded-lg bg-amber-500/20 border border-amber-500/30 px-2.5 py-1.5 backdrop-blur-md">
                <div className="flex h-5 w-5 items-center justify-center rounded bg-amber-500/20 text-amber-400">
                  <Folder size={12} />
                </div>
                <span className="text-xs font-semibold text-amber-400">@{projectRootChip}</span>
                <button
                  onClick={() => { setProjectRoot(null); setProjectRootChip(null); }}
                  className="ml-1 rounded-full p-0.5 text-amber-400/60 hover:bg-amber-500/20 hover:text-amber-400 transition-colors"
                >
                  <X size={12} />
                </button>
              </div>
            </motion.div>
          )}
          {attachedClipboardText && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 10 }}
              className="relative self-start"
            >
              <div className="flex items-center gap-2 rounded-lg bg-blue-500/20 border border-blue-500/30 px-2.5 py-1.5 backdrop-blur-md">
                <div className="flex h-5 w-5 items-center justify-center rounded bg-blue-500/20 text-blue-400">
                  <Clipboard size={12} />
                </div>
                <span className="text-xs font-semibold text-blue-400 max-w-[120px] truncate">@clipboard</span>
                <button
                  onClick={() => setAttachedClipboardText(null)}
                  className="ml-1 rounded-full p-0.5 text-blue-400/60 hover:bg-blue-500/20 hover:text-blue-400 transition-colors"
                >
                  <X size={12} />
                </button>
              </div>
            </motion.div>
          )}
          {kioskOverlay && kioskSelection && (
            <motion.div
              key="kiosk-selection-chip"
              initial={{ opacity: 0, scale: 0.9, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 10 }}
              className="relative self-start"
            >
              <button
                onClick={onAddKioskSelection}
                className="flex items-center gap-2 rounded-lg bg-pink-600/20 hover:bg-pink-600/40 border border-pink-500/30 px-2.5 py-1.5 backdrop-blur-md transition-colors text-left"
                title="Click to insert selected text into input field"
              >
                <div className="flex h-5 w-5 items-center justify-center rounded bg-pink-500/20 text-pink-400">
                  <Plus size={12} />
                </div>
                <span className="text-xs font-semibold text-pink-300 max-w-[200px] truncate">
                  Add Selection: "{kioskSelection}"
                </span>
              </button>
              <button
                onClick={onClearKioskSelection}
                className="absolute -right-1.5 -top-1.5 rounded-full bg-neutral-800 border border-white/10 p-0.5 text-neutral-400 hover:text-white"
                title="Dismiss"
              >
                <X size={8} />
              </button>
            </motion.div>
          )}
          {attachedFiles.length > 0 && attachedFiles.map((file, idx) => (
            <motion.div
              key={`file-${file.name}-${idx}`}
              initial={{ opacity: 0, scale: 0.9, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 10 }}
              className="relative self-start"
            >
              <div className="flex items-center gap-2 rounded-lg bg-cyan-500/20 border border-cyan-500/30 px-2.5 py-1.5 backdrop-blur-md">
                <div className="flex h-5 w-5 items-center justify-center rounded bg-cyan-500/20 text-cyan-400">
                  <FileText size={12} />
                </div>
                <span className="text-xs font-semibold text-cyan-400 max-w-[120px] truncate" title={file.name}>@{file.name}</span>
                <span className="text-[10px] text-cyan-500/50">{file.size > 1024 ? `${(file.size / 1024).toFixed(0)}KB` : `${file.size}B`}</span>
                <button
                  onClick={() => onRemoveAttachedFile?.(idx)}
                  className="ml-0.5 rounded-full p-0.5 text-cyan-400/60 hover:bg-cyan-500/20 hover:text-cyan-400 transition-colors"
                >
                  <X size={12} />
                </button>
              </div>
            </motion.div>
          ))}
          <KnowledgeAttachmentChips attachedKnowledge={attachedKnowledge} onDetach={onDetachKnowledge} />
        </AnimatePresence>

          <div className="flex items-end gap-2">
            <div className="relative">
              <button
                ref={attachmentBtnRef}
                onClick={() => setIsAttachmentPopoverOpen(!isAttachmentPopoverOpen)}
                disabled={isLoading || isCapturing}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 shadow-sm transition active:scale-95 disabled:opacity-50 ${isAttachmentPopoverOpen ? "bg-neutral-600 text-white" : "bg-neutral-800 text-neutral-400 hover:bg-neutral-700 hover:text-neutral-200"}`}
                title="Attach"
              >
                {isCapturing ? (
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-400 border-t-transparent" />
                ) : (
                  <Paperclip size={18} />
                )}
              </button>

              <AnimatePresence>
                {isAttachmentPopoverOpen && (
                  <AttachmentPopover
                    isOpen={isAttachmentPopoverOpen}
                    onClose={() => setIsAttachmentPopoverOpen(false)}
                    triggerRef={attachmentBtnRef}
                    onFileUpload={onFileUpload}
                    onCaptureScreen={onCaptureScreen}
                    onPickProjectPath={onPickProjectPath}
                    onAttachClipboard={onAttachClipboard}
                    onOpenCustomKnowledge={() => {
                      setIsAttachmentPopoverOpen(false);
                      setIsKnowledgePickerOpen(true);
                    }}
                  />
                )}
              </AnimatePresence>

              <KnowledgePickerModal
                isOpen={isKnowledgePickerOpen}
                onClose={() => setIsKnowledgePickerOpen(false)}
                onSelect={(pack) => onAttachKnowledge?.(pack)}
                attachedIds={attachedKnowledge.map((k) => k.id)}
                variant="popover"
              />
            </div>

            {/* Text input container */}
            <div className="relative flex flex-col w-full justify-end group">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    onSend();
                  }
                }}
                onPaste={(e) => {
                  if (isLoading) return;
                  const items = e.clipboardData?.items || [];
                  for (const item of items) {
                    if (item.kind === "file" && item.type.startsWith("image/")) {
                      const file = item.getAsFile();
                      if (file) {
                        e.preventDefault();
                        attachFile(file);
                      }
                      break;
                    }
                  }
                }}
                placeholder={chatMode === 'coding' ? "Ask a coding question, edit files, or execute tests..." : "Tell Rie what to do..."}
                className={`custom-scrollbar w-full resize-none rounded-2xl border bg-neutral-800/80 px-3 py-2 text-[13px] text-neutral-100 placeholder-neutral-500 shadow-sm outline-none transition-all placeholder:transition-opacity border-white/10 focus:bg-neutral-800 ${chatMode === 'agent' ? 'focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10' : chatMode === 'coding' ? 'focus:border-violet-500 focus:ring-4 focus:ring-violet-500/10' : 'focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10'} disabled:opacity-50 max-h-[280px]`}
                disabled={isLoading}
              />
            </div>
            <AnimatePresence mode="wait" initial={false}>
              {isLoading ? (
                <motion.button
                  key="btn-loading"
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  id="send-btn"
                  type="button"
                  onClick={() => onCancelRequest?.()}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/20 text-red-400 hover:bg-red-500/40 shadow-sm transition active:scale-95"
                  title="Stop generating"
                >
                  <div className="relative flex items-center justify-center">
                    <div className="absolute h-6 w-6 animate-spin rounded-full border-2 border-red-500/30 border-t-red-500" />
                    <Square size={12} fill="currentColor" />
                  </div>
                </motion.button>
              ) : hasContent ? (
                <motion.button
                  key="btn-send"
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  id="send-btn"
                  type="button"
                  onClick={onSend}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-neutral-700 hover:bg-neutral-600 text-neutral-100 shadow-sm transition active:scale-95"
                  title="Send message"
                >
                  <Send size={18} />
                </motion.button>
              ) : (
                <motion.button
                  key="btn-live-voice"
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  id="send-btn"
                  type="button"
                  onClick={onToggleLiveVoice}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-neutral-800 hover:bg-neutral-700 text-neutral-400 hover:text-white shadow-sm transition active:scale-95"
                  title="Voice conversation (Gemini Live)"
                >
                  <Mic size={17} />
                </motion.button>
              )}
            </AnimatePresence>
          </div>
      </div>
    </footer>
  );
}
