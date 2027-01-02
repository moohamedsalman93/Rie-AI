import { composerPlan } from "./TodoPlan";
import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { ArrowLeft, Bot, MessageSquare, ArrowDownLeft, ArrowUpRight } from "./common/icons";
import { getSubchatInfo } from "../services/chatApi";
import { ChatHeader } from "./ChatHeader";
import { FloatingScheduleSheet } from "./FloatingScheduleSheet";
import { ChatMessages } from "./ChatMessages";
import { ChatInputArea } from "./ChatInputArea";
import { HistorySidebar } from "./HistorySidebar";
import { Terminal } from "./Terminal";
import { WelcomeScreen } from "./WelcomeScreen";
import { SettingsPage } from "./SettingsPage";
export function FloatingChatWindow({
  showWelcome,
  setShowWelcome,
  isSettingsOpen,
  setIsSettingsOpen,
  onOpenSettingsWindow = null,
  apiStatus,
  retryStatus = null,
  isMenuOpen,
  setIsMenuOpen,
  windowMode,
  onToggleWindowMode,
  onOpenHistory,
  onNewChat,
  onMinimize,
  onCloseApp,
  onDragStart,
  isTerminalOpen,
  onToggleTerminal,
  onCloseTerminal,
  isHistoryOpen,
  onCloseHistory,
  onSelectThread,
  onDeleteThread,
  onClearAllHistory,
  activeThreadId,
  streamingThreads,
  messages,
  sessionsByThread = {},
  isLoading,
  streamingBotMessageId,
  messagesEndRef,
  input,
  setInput,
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
  onFileUpload,
  attachedFiles = [],
  onRemoveAttachedFile,
  onCaptureScreen,
  onPickProjectPath,
  onAttachClipboard,
  onSend,
  onAnswerQuestion,
  onCancelRequest,
  chatMode,
  setChatMode,
  speedMode,
  setSpeedMode,
  textareaRef,
  terminalLogs,
  isWindowDraggingFile,
  pendingAction,
  onActionDecision,
  onDeleteMessage,
  onOpenMessageInNewChat,
  onClearTerminal,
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
  isScheduleSheetOpen = false,
  onCloseScheduleSheet = () => { },
  onOpenScheduleSheet = () => { },
  friends = [],
  friendThreadMeta = {},
  activeFriendMeta = null,
  onSelectFriendChat = () => { },
  onStartFriendChat = () => { },
  connectionRequests = { incoming: [], outgoing: [] },
  onAcceptConnectionRequest = () => { },
  onDeclineConnectionRequest = () => { },
  isFriendsQuickOpen = false,
  onToggleFriendsQuick = () => { },
  attachedKnowledge = [],
  onAttachKnowledge = () => { },
  onDetachKnowledge = () => { },
  settings = {},
  contextBreakdown = null,
  kioskOverlay = false,
  kioskSelection = null,
  onAddKioskSelection = null,
  onClearKioskSelection = null,
  provider,
  onSelectProvider,
  onUpdateSetting,
  onToggleLiveVoice = () => { },
  voiceControls = null,
  onCancelSubAgent,
  side = "left",
  parentThreadInfo: propParentThreadInfo = null,
}) {
  const origin = side === "right" ? "top right" : "top left";
  const [internalParentThreadInfo, setInternalParentThreadInfo] = useState(null);
  const parentThreadInfo = propParentThreadInfo ??
    (internalParentThreadInfo?.id === activeThreadId ? internalParentThreadInfo : null);

  useEffect(() => {
    if (propParentThreadInfo !== null && propParentThreadInfo !== undefined) return;
    let cancelled = false;
    getSubchatInfo(activeThreadId)
      .then((info) => {
        if (!cancelled) setInternalParentThreadInfo(info);
      })
      .catch(() => {
        if (!cancelled) setInternalParentThreadInfo(null);
      });

    return () => {
      cancelled = true;
    };
  }, [activeThreadId, propParentThreadInfo]);

  const isConnectionChat = Boolean(
    activeFriendMeta?.isFriendChat ||
    activeFriendMeta?.friendId ||
    friendThreadMeta?.[activeThreadId]?.isFriendChat ||
    friendThreadMeta?.[activeThreadId]?.friendId ||
    friendThreadMeta?.[String(activeThreadId)]?.isFriendChat ||
    friendThreadMeta?.[String(activeThreadId)]?.friendId
  );

  const pinnedPlan = composerPlan(messages, voiceControls);
  return (
    <motion.section
      key="chat"
      initial={{ opacity: 0, scale: 0.15, filter: "blur(6px)" }}
      animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
      exit={{ opacity: 0, scale: 0.15, filter: "blur(6px)" }}
      transition={{
        type: "spring",
        stiffness: 350,
        damping: 28,
        mass: 0.7
      }}
      className="pointer-events-auto w-full relative h-full flex flex-col overflow-hidden bg-transparent rounded-2xl z-0"
      style={{
        transformOrigin: origin,
        '--floating-chat-opacity': settings?.floating_chat_opacity ?? 0.85
      }}
    >
      <ChatHeader
        isConnectionChat={isConnectionChat}
        apiStatus={apiStatus}
        isMenuOpen={isMenuOpen}
        setIsMenuOpen={setIsMenuOpen}
        windowMode={windowMode}
        onToggleWindowMode={onToggleWindowMode}
        onOpenSettings={() => {
          if (onOpenSettingsWindow) {
            onOpenSettingsWindow();
            return;
          }
          setShowWelcome(false);
          setIsSettingsOpen(true);
        }}
        onOpenHistory={onOpenHistory}
        onNewChat={onNewChat}
        onMinimize={onMinimize}
        onCloseApp={onCloseApp}
        onDragStart={onDragStart}
        isTerminalOpen={isTerminalOpen}
        onToggleTerminal={onToggleTerminal}
        chatMode={chatMode}
        setChatMode={setChatMode}
        speedMode={speedMode}
        setSpeedMode={setSpeedMode}
        provider={provider}
        onSelectProvider={onSelectProvider}
        settings={settings}
        contextBreakdown={contextBreakdown}
        currentThreadId={activeThreadId}
        messages={messages}
        scheduleNotifications={scheduleNotifications}
        scheduleUnreadCount={scheduleUnreadCount}
        onScheduleMarkRead={onScheduleMarkRead}
        onScheduleMarkAllRead={onScheduleMarkAllRead}
        onScheduleOpenChat={onScheduleOpenChat}
        availableUpdate={availableUpdate}
        updateDownloaded={updateDownloaded}
        updateDownloading={updateDownloading}
        updateDownloadProgress={updateDownloadProgress}
        updateBannerDismissed={updateBannerDismissed}
        updateNotificationDismissed={updateNotificationDismissed}
        onDownloadUpdate={onDownloadUpdate}
        onInstallUpdate={onInstallUpdate}
        onDismissUpdateNotification={onDismissUpdateNotification}
        onOpenSchedule={onOpenScheduleSheet}
        onToggleFriends={onToggleFriendsQuick}
        kioskOverlay={kioskOverlay}
      />

      {showWelcome ? (
        <WelcomeScreen
          onGetStarted={() => setShowWelcome(false)}
          onMouseDown={onDragStart}
          onMinimize={onMinimize}
          onClose={onCloseApp}
        />
      ) : isSettingsOpen ? (
        <SettingsPage onClose={() => setIsSettingsOpen(false)} onClearAllHistory={onClearAllHistory} />
      ) : (
        <>
          <div className="flex flex-1 min-h-0 w-full overflow-hidden">
            <HistorySidebar
              isOpen={isHistoryOpen}
              onClose={onCloseHistory}
              onSelectThread={onSelectThread}
              onDeleteThread={onDeleteThread}
              onNewChat={onNewChat}
              currentThreadId={activeThreadId}
              streamingThreads={streamingThreads}
              windowMode={windowMode}
              friends={friends}
              friendThreadMeta={friendThreadMeta}
              onSelectFriendChat={onSelectFriendChat}
              onStartFriendChat={onStartFriendChat}
              connectionRequests={connectionRequests}
              onAcceptConnectionRequest={onAcceptConnectionRequest}
              onDeclineConnectionRequest={onDeclineConnectionRequest}
              sessionsByThread={sessionsByThread}
              apiStatus={apiStatus}
            />
            <div className="flex-1 flex flex-col relative min-w-0 h-full min-h-0">
              {isFriendsQuickOpen && (
                <div className="absolute left-3 top-12 z-30 max-h-72 w-72 overflow-y-auto rounded-xl border border-white/10 bg-neutral-900/95 p-2 shadow-xl backdrop-blur">
                  <div className="mb-1 px-1 text-[11px] font-semibold text-neutral-300">Connections</div>
                  {connectionRequests?.incoming?.length > 0 && (
                    <div className="mb-2 space-y-1.5 pb-2 border-b border-white/10">
                      <div className="text-[10px] font-semibold text-amber-400 uppercase tracking-wider px-1">
                        Requests ({connectionRequests.incoming.length})
                      </div>
                      {connectionRequests.incoming.map((req) => (
                        <div key={req.id} className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2 space-y-1.5">
                          <div className="text-xs font-medium text-white truncate">{req.sender_email}</div>
                          <div className="flex items-center gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => onAcceptConnectionRequest(req.id)}
                              className="flex-1 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-[10px] font-semibold text-white transition-colors cursor-pointer text-center"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeclineConnectionRequest(req.id)}
                              className="px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-[10px] font-medium text-neutral-300 transition-colors cursor-pointer text-center"
                            >
                              Decline
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {friends.length === 0 && (!connectionRequests?.incoming || connectionRequests.incoming.length === 0) ? (
                    <div className="px-2 py-2 text-xs text-neutral-500">No connections.</div>
                  ) : (
                    friends.map((friend) => {
                      const displayName = friend.email || friend.name || "Connection";
                      const isOnline = Boolean(friend.is_online);
                      return (
                        <div key={friend.id} className="mb-1 rounded-lg border border-white/10 bg-neutral-900/60 p-2 flex items-center justify-between hover:bg-neutral-850 transition-colors">
                          <div className="flex items-center gap-2 min-w-0 pr-2">
                            <span className="relative flex h-2 w-2 shrink-0">
                              {isOnline && (
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                              )}
                              <span
                                className={`relative inline-flex rounded-full h-2 w-2 ${isOnline ? "bg-emerald-500" : "bg-neutral-600"
                                  }`}
                              />
                            </span>
                            <div className="min-w-0">
                              <span className="truncate text-xs text-neutral-200 block font-medium">{displayName}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onStartFriendChat(friend)}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
                              title="Inbound communication"
                            >
                              <ArrowDownLeft size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onStartFriendChat(friend)}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
                              title="Outbound communication"
                            >
                              <ArrowUpRight size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onStartFriendChat(friend)}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
                              title={`Chat with ${displayName}`}
                            >
                              <MessageSquare size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
              {parentThreadInfo && (
                <div className="sticky top-0 z-20 flex items-center justify-between px-3 py-1.5 bg-neutral-900/90 border-b border-emerald-500/20 backdrop-blur-md shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectThread(parentThreadInfo.parent_thread_id)}
                    className="flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
                  >
                    <ArrowLeft size={13} />
                    <span>Return to Parent Chat</span>
                  </button>
                  <span className="text-[10px] text-neutral-400 truncate max-w-[150px] font-mono">
                    {parentThreadInfo.title || "Subchat"}
                  </span>
                </div>
              )}
              <ChatMessages
                pinnedPlan={pinnedPlan}
                onOpenSubchat={(subchatId) => onSelectThread(subchatId)}
                isVoiceActive={Boolean(voiceControls)}
                messages={messages}
                isLoading={isLoading}
                streamingBotMessageId={streamingBotMessageId}
                messagesEndRef={messagesEndRef}
                pendingAction={pendingAction}
                onActionDecision={onActionDecision}
                onDeleteMessage={onDeleteMessage}
                onSend={onSend}
                onAnswerQuestion={onAnswerQuestion}
                onOpenInNewChat={onOpenMessageInNewChat}
                activeFriendMeta={activeFriendMeta}
                attachedKnowledge={attachedKnowledge}
                retryStatus={retryStatus}
                onCancelSubAgent={onCancelSubAgent}
                setInput={setInput}
                textareaRef={textareaRef}
              />
            </div>
          </div>

          <ChatInputArea
            pinnedPlan={pinnedPlan}
            voiceControls={voiceControls}
            input={input}
            setInput={setInput}
            isLoading={isLoading}
            isCapturing={isCapturing}
            isAttachmentPopoverOpen={isAttachmentPopoverOpen}
            setIsAttachmentPopoverOpen={setIsAttachmentPopoverOpen}
            attachedImage={attachedImage}
            setAttachedImage={setAttachedImage}
            isScreenAttached={isScreenAttached}
            setIsScreenAttached={setIsScreenAttached}
            projectRoot={projectRoot}
            projectRootChip={projectRootChip}
            setProjectRoot={setProjectRoot}
            setProjectRootChip={setProjectRootChip}
            attachedClipboardText={attachedClipboardText}
            setAttachedClipboardText={setAttachedClipboardText}
            onFileUpload={onFileUpload}
            attachedFiles={attachedFiles}
            onRemoveAttachedFile={onRemoveAttachedFile}
            onCaptureScreen={onCaptureScreen}
            onPickProjectPath={onPickProjectPath}
            onAttachClipboard={onAttachClipboard}
            onSend={onSend}
            onCancelRequest={onCancelRequest}
            textareaRef={textareaRef}
            isWindowDraggingFile={isWindowDraggingFile}
            attachedKnowledge={attachedKnowledge}
            onAttachKnowledge={onAttachKnowledge}
            onDetachKnowledge={onDetachKnowledge}
            kioskOverlay={kioskOverlay}
            kioskSelection={kioskSelection}
            onAddKioskSelection={onAddKioskSelection}
            onClearKioskSelection={onClearKioskSelection}
            provider={provider}
            onSelectProvider={onSelectProvider}
            settings={settings}
            onOpenSettings={onOpenSettingsWindow}
            onUpdateSetting={onUpdateSetting}
            onToggleLiveVoice={onToggleLiveVoice}
          />

          <Terminal
            isOpen={isTerminalOpen}
            onClose={onCloseTerminal}
            onClear={onClearTerminal}
            logs={terminalLogs}
          />

          <FloatingScheduleSheet
            open={isScheduleSheetOpen}
            onClose={onCloseScheduleSheet}
            apiStatus={apiStatus}
            notifications={scheduleNotifications}
            unreadCount={scheduleUnreadCount}
            onMarkRead={onScheduleMarkRead}
            onMarkAllRead={onScheduleMarkAllRead}
            onOpenChat={onScheduleOpenChat}
          />
        </>
      )}
    </motion.section>
  );
}
