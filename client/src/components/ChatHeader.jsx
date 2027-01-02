import { motion, AnimatePresence } from "framer-motion";
import { CalendarClock, Users, MoreVertical, Terminal, Maximize2, Settings, History, Plus, Minus, X } from "./common/icons";
import { ModeToggle } from "./ModeToggle";
import { LlmProviderSelector } from "./LlmProviderSelector";
import { ContextCircleBar } from "./ContextCircleBar";
import { ScheduleNotificationsBell } from "./ScheduleNotificationsBell";
import logo from "../assets/logo.png";

export function ChatHeader({
  apiStatus,
  isMenuOpen,
  setIsMenuOpen,
  windowMode,
  onToggleWindowMode,
  onOpenSettings,
  onOpenHistory,
  onNewChat,
  onMinimize,
  onCloseApp,
  onDragStart,
  isTerminalOpen,
  onToggleTerminal,
  chatMode,
  setChatMode,
  speedMode,
  setSpeedMode,
  scheduleNotifications = [],
  scheduleUnreadCount,
  onScheduleMarkRead = () => { },
  onScheduleMarkAllRead = () => { },
  onScheduleOpenChat = () => { },
  availableUpdate = null,
  updateDownloaded = false,
  updateDownloading = false,
  updateDownloadProgress = 0,
  updateBannerDismissed = false,
  updateNotificationDismissed = false,
  onDownloadUpdate,
  onInstallUpdate,
  onDismissUpdateNotification,
  /** Floating mode: opens full schedule sheet from ⋮ menu */
  onOpenSchedule = null,
  onToggleFriends = null,
  provider,
  onSelectProvider,
  settings = {},
  contextBreakdown = null,
  currentThreadId = null,
  messages = [],
  isConnectionChat = false,
}) {
  return (
    <header
      data-tauri-drag-region
      className="flex rounded-xl absolute w-[95%] left-1/2 -translate-x-1/2 top-1 border-b border-neutral-700/40 bg-neutral-800   h-10 items-center justify-between gap-3 px-2 py-2.5 z-40"
      onMouseDown={onDragStart}
    >
      <div className="flex items-center gap-2">
        <img src={logo} alt="Rie-AI" className="h-6 w-6 object-contain" />
        <div className="flex flex-col">
          <span className="text-xs font-medium text-neutral-100">Rie-AI Assistant</span>
          <span className={`text-[10px] font-medium ${apiStatus === "online" ? "text-emerald-400/80" : apiStatus === "checking" ? "text-amber-400/80" : "text-red-400/80"}`}>
            {apiStatus === "online" ? "Online" : apiStatus === "checking" ? "Connecting..." : "Offline"}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <ScheduleNotificationsBell
          notifications={scheduleNotifications}
          unreadCount={scheduleUnreadCount}
          onMarkRead={onScheduleMarkRead}
          onMarkAllRead={onScheduleMarkAllRead}
          onOpenChat={onScheduleOpenChat}
          apiStatus={apiStatus}
          windowMode={windowMode}
          availableUpdate={availableUpdate}
          updateDownloaded={updateDownloaded}
          updateDownloading={updateDownloading}
          updateDownloadProgress={updateDownloadProgress}
          updateBannerDismissed={updateBannerDismissed}
          updateNotificationDismissed={updateNotificationDismissed}
          onDownloadUpdate={onDownloadUpdate}
          onInstallUpdate={onInstallUpdate}
          onDismissUpdateNotification={onDismissUpdateNotification}
        />
        <div className="relative">
          <button
            onClick={(e) => { e.stopPropagation(); setIsMenuOpen(!isMenuOpen); }}
            onMouseDown={(e) => e.stopPropagation()}
            className={`rounded-full p-1 transition bg-neutral-700/60 hover:text-neutral-200 ${isMenuOpen ? "text-emerald-400" : "text-neutral-400"}`}
            title="More options"
          >
            <MoreVertical size={14} />
          </button>

          <AnimatePresence>
            {isMenuOpen && (
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: -10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: -10 }}
                transition={{ duration: 0.2 }}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-48 origin-top-right rounded-xl border border-neutral-700 bg-neutral-800/95 p-1.5 shadow-2xl backdrop-blur-xl z-50 overflow-visible"
              >
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleTerminal();
                    setIsMenuOpen(false);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs transition-colors ${isTerminalOpen ? "bg-emerald-500/10 text-emerald-400" : "text-neutral-300 hover:bg-neutral-700/50 hover:text-white"}`}
                >
                  <Terminal size={14} className="shrink-0" />
                  <span>System Terminal</span>
                </button>


                {windowMode === "floating" && typeof onOpenSchedule === "function" && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenSchedule();
                      setIsMenuOpen(false);
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-neutral-300 transition-colors hover:bg-neutral-700/50 hover:text-white"
                  >
                    <CalendarClock className="h-3.5 w-3.5 shrink-0 text-neutral-300" />
                    <span>Schedule</span>
                  </button>
                )}
                {windowMode === "floating" && typeof onToggleFriends === "function" && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFriends();
                      setIsMenuOpen(false);
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-neutral-300 transition-colors hover:bg-neutral-700/50 hover:text-white"
                  >
                    <Users className="h-3.5 w-3.5 shrink-0 text-neutral-300" />
                    <span>Connections</span>
                  </button>
                )}

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleWindowMode();
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-neutral-300 transition-colors hover:bg-neutral-700/50 hover:text-white"
                >
                  <Maximize2 size={14} className="shrink-0" />
                  <span>{windowMode === "floating" ? "Normal Mode" : "Floating Mode"}</span>
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenSettings();
                    setIsMenuOpen(false);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-neutral-300 transition-colors hover:bg-neutral-700/50 hover:text-white"
                >
                  <Settings size={14} className="shrink-0" />
                  <span>Settings</span>
                </button>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenHistory();
                    setIsMenuOpen(false);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-neutral-300 transition-colors hover:bg-neutral-700/50 hover:text-white"
                >
                  <History size={14} className="shrink-0" />
                  <span>History</span>
                </button>

                <div className="my-1 h-[1px] bg-neutral-700/50" />
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onNewChat();
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-neutral-300 transition-colors hover:bg-neutral-700/50 hover:text-white"
                >
                  <Plus size={14} className="shrink-0" />
                  <span>New Chat</span>
                </button>

                <div className="my-1 h-[1px] bg-neutral-700/50" />

                {onSelectProvider && !isConnectionChat && (
                  <div className="py-1 flex items-center justify-between gap-2 px-1">
                    <span className="text-[11px] text-neutral-400 font-medium select-none">Provider:</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <ContextCircleBar
                        threadId={currentThreadId}
                        contextData={contextBreakdown}
                        messages={messages}
                        provider={provider}
                        settings={settings}
                      />
                      <LlmProviderSelector
                      provider={provider}
                      onSelectProvider={onSelectProvider}
                      settings={settings}
                    />
                    </div>
                  </div>
                )}

                {!isConnectionChat && (
                  <div className=" py-1">
                    <ModeToggle
                      chatMode={chatMode}
                      setChatMode={setChatMode}
                      speedMode={speedMode}
                      setSpeedMode={setSpeedMode}
                      provider={provider}
                    />
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <button
          onClick={(e) => { e.stopPropagation(); onMinimize(); }}
          onMouseDown={(e) => e.stopPropagation()}
          className="rounded-full p-1 text-neutral-400 transition bg-neutral-700/60 hover:text-neutral-200"
          title={windowMode === 'normal' ? "Minimize" : "Minimize to bubble"}
        >
          <Minus size={14} className="shrink-0 block" />
        </button>

        {windowMode === 'normal' && (
          <>
            <button
              onClick={(e) => { e.stopPropagation(); onCloseApp(); }}
              onMouseDown={(e) => e.stopPropagation()}
              className="rounded-full p-1 text-neutral-400 transition bg-red-500/20 hover:bg-red-500/50 hover:text-white"
              title="Close"
            >
              <X size={14} className="shrink-0" />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
