import { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    GitBranch,
    Info,
    RotateCw,
    ChevronDown,
    ChevronRight,
    Users,
    Trash2,
    RefreshCw,
    Mic,
    Plus,
    Folder,
    ArrowUp,
    Sparkles,
    ShieldCheck,
    Square,
    Globe,
    CalendarDays,
    PenLine,
    Search,
    Target,
    Compass,
    Hammer,
    FlaskConical,
    Paperclip,
    Network,
} from 'lucide-react';
import { getHistory, getBrowserStatus, getSwarmAgents, cancelLiveJob, cancelSubchat } from '../services/chatApi';
import { ConfirmationModal } from './ConfirmationModal';
import { MarkdownMessage } from './MarkdownMessage';
import { LinkPreview } from './LinkPreview';
import { ToolChip, ToolCallGroup, SubAgentActivity } from './ToolChip';
import { HITLApproval } from './HITLApproval';
import { ModeToggle } from './ModeToggle';
import { LlmProviderSelector } from './LlmProviderSelector';
import { ContextCircleBar } from './ContextCircleBar';
import { ThinkingBlock } from './ThinkingBlock';
import { QuestionBlock } from './QuestionBlock';
import { CustomUiContainer } from './custom_ui/CustomUiContainer';
import { AttachmentPopover } from './AttachmentPopover';
import VoiceControls from './VoiceControls';
import VoiceToolActivity from './VoiceToolActivity';
import VoiceSubAgentActivity from './VoiceSubAgentActivity';
import SubchatDrawer from './SubchatDrawer';
import { useChatStore } from '../stores/useChatStore';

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
        if (block.type === 'tool') {
            currentToolGroup.push(block);
        } else if (block.type === 'voice_tool') {
            flushToolGroup();
            elements.push(<VoiceToolActivity key={block.id} item={block} />);
        } else if (block.type === 'voice_subagent') {
            flushToolGroup();
            elements.push(
                <VoiceSubAgentActivity
                    key={block.id || `voice-subagent-${idx}`}
                    block={block}
                    onCancel={onCancelSubAgent}
                />
            );
        } else if (block.type === 'subagent') {
            flushToolGroup();
            elements.push(<SubAgentActivity key={block.id || `subagent-${idx}`} block={block} onOpenSubchat={onOpenSubchat} />);
        } else if (block.type === 'thought') {
            flushToolGroup();
            elements.push(
                <ThinkingBlock
                    key={`thought-${idx}`}
                    block={block}
                    isStreaming={isStreaming && block.isThinking}
                />
            );
        } else if (block.type === 'question' || block.type === 'ask_question') {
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
        } else if (block.type === 'custom_ui') {
            flushToolGroup();
            elements.push(
                <CustomUiContainer
                    key={block.id || `custom-ui-${idx}`}
                    data={block.data}
                    code={block.raw}
                    type={block.uiType || 'ui'}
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
import { ScheduledTasksPanel } from './ScheduledTasksPanel';
import { ScheduleNotificationsBell } from './ScheduleNotificationsBell';
import { KnowledgeAttachmentChips, KnowledgeHistoryBadge, KnowledgeChatBanner } from './KnowledgeAttachmentChips';
import { KnowledgePickerModal } from './KnowledgePickerModal';
import { LiveCamoufoxPanel } from './LiveCamoufoxPanel';
import { SwarmPanel } from './SwarmPanel';
import { HistorySidebar } from './HistorySidebar';
import { fetchActiveSkills } from '../services/skillsApi';
import logo from '../assets/logo.png';

export function NormalModeLayout({
    messages,
    sessionsByThread = {},
    input,
    setInput,
    isLoading,
    streamingThreads = new Set(),
    onSend,
    onAnswerQuestion,
    onCancel,
    onSelectThread,
    onDeleteThread = () => { },
    onNewChat,
    currentThreadId,
    onOpenSettings,
    onToggleFloating,
    onCloseApp,
    onMinimize,
    isTerminalOpen,
    onToggleTerminal,
    onCloseTerminal,
    terminalLogs,
    apiStatus,
    messagesEndRef,
    textareaRef,
    streamingBotMessageId,
    attachedImage,
    setAttachedImage,
    isScreenAttached,
    setIsScreenAttached,
    projectRoot,
    projectRootChip,
    setProjectRoot,
    setProjectRootChip,
    onFileUpload,
    attachedFiles = [],
    onRemoveAttachedFile,
    onCaptureScreen,
    onPickProjectPath,
    isCapturing,
    isAttachmentPopoverOpen,
    setIsAttachmentPopoverOpen,
    attachedClipboardText,
    setAttachedClipboardText,
    onAttachClipboard,
    onDeleteMessage,
    onOpenMessageInNewChat,
    isWindowDraggingFile,
    pendingAction,
    onActionDecision,
    chatMode,
    setChatMode,
    speedMode,
    setSpeedMode,
    onClearTerminal,
    scheduleNotifications = [],
    scheduleUnreadCount = 0,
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
    friends = [],
    friendThreadMeta = {},
    activeFriendMeta = null,
    onSelectFriendChat = () => { },
    onStartFriendChat = () => { },
    connectionRequests = { incoming: [], outgoing: [] },
    onAcceptConnectionRequest = () => { },
    onDeclineConnectionRequest = () => { },
    attachedKnowledge = [],
    onAttachKnowledge = () => { },
    onDetachKnowledge = () => { },
    retryStatus = null,
    provider,
    onSelectProvider,
    settings = {},
    contextBreakdown = null,
    onUpdateSetting,
    onToggleLiveVoice = () => { },
    voiceControls = null,
    onCancelSubAgent,
}) {
    const {
        activeSubchatId,
        activeSubchatParentId,
        activeSubchatTitle,
        activeSubchatType,
        isSubchatDrawerOpen,
        openSubchat,
        closeSubchatDrawer,
    } = useChatStore();

    const [dragCounter, setDragCounter] = useState(0);
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
        return localStorage.getItem("rie_sidebar_collapsed") === "true";
    });

    useEffect(() => {
        localStorage.setItem("rie_sidebar_collapsed", String(isSidebarCollapsed));
    }, [isSidebarCollapsed]);
    const [showExitConfirm, setShowExitConfirm] = useState(false);
    const [isKnowledgePickerOpen, setIsKnowledgePickerOpen] = useState(false);
    const [isBrowserPanelOpen, setIsBrowserPanelOpen] = useState(false);
    const [isSwarmPanelOpen, setIsSwarmPanelOpen] = useState(false);
    const [swarmData, setSwarmData] = useState({ jobs: [], subchats: [], running_count: 0 });
    const [isRefreshingSwarm, setIsRefreshingSwarm] = useState(false);

    const prevTerminalOpenRef = useRef(isTerminalOpen);
    const prevBrowserOpenRef = useRef(isBrowserPanelOpen);
    const prevSwarmOpenRef = useRef(isSwarmPanelOpen);
    const prevSidebarCollapsedRef = useRef(isSidebarCollapsed);

    useEffect(() => {
        if (isTerminalOpen && !prevTerminalOpenRef.current) {
            setIsSidebarCollapsed(true);
            setIsBrowserPanelOpen(false);
            setIsSwarmPanelOpen(false);
        }
        prevTerminalOpenRef.current = isTerminalOpen;
    }, [isTerminalOpen]);

    useEffect(() => {
        if (isBrowserPanelOpen && !prevBrowserOpenRef.current) {
            setIsSidebarCollapsed(true);
            onCloseTerminal?.();
            setIsSwarmPanelOpen(false);
        }
        prevBrowserOpenRef.current = isBrowserPanelOpen;
    }, [isBrowserPanelOpen, onCloseTerminal]);

    useEffect(() => {
        if (isSwarmPanelOpen && !prevSwarmOpenRef.current) {
            setIsSidebarCollapsed(true);
            onCloseTerminal?.();
            setIsBrowserPanelOpen(false);
        }
        prevSwarmOpenRef.current = isSwarmPanelOpen;
    }, [isSwarmPanelOpen, onCloseTerminal]);

    useEffect(() => {
        if (!isSidebarCollapsed && prevSidebarCollapsedRef.current) {
            onCloseTerminal?.();
            setIsBrowserPanelOpen(false);
            setIsSwarmPanelOpen(false);
        }
        prevSidebarCollapsedRef.current = isSidebarCollapsed;
    }, [isSidebarCollapsed, onCloseTerminal]);
    const [browserEngine, setBrowserEngine] = useState(() => localStorage.getItem("rie_browser_engine") || "default");
    const [isBrowserBinaryAvailable, setIsBrowserBinaryAvailable] = useState(false);
    const attachmentBtnRef = useRef(null);

    const botReplyCount = messages.filter(
        (msg) => msg.from === 'bot' && ((msg.blocks && msg.blocks.length > 0) || (msg.text && msg.text.trim()))
    ).length;
    const toolTooltipPlacement = botReplyCount <= 2 ? 'bottom' : 'top';
    const hasStreamingContent = messages.some((msg) => {
        if (msg.from !== 'bot' || msg.id !== streamingBotMessageId) return false;
        const hasActiveBlocks = (msg.blocks || []).some(
            (block) =>
                (block.type === 'text' && block.text && block.text.trim()) ||
                (block.type === 'thought' && block.text && block.text.trim()) ||
                block.type === 'tool'
        );
        return hasActiveBlocks || (msg.text && msg.text.trim());
    });
    const shouldShowThinkingShimmer = Boolean((isLoading && !hasStreamingContent) || retryStatus?.message);
    const isConnectionChat = Boolean(
        activeFriendMeta?.isFriendChat ||
        activeFriendMeta?.friendId ||
        friendThreadMeta?.[currentThreadId]?.isFriendChat ||
        friendThreadMeta?.[currentThreadId]?.friendId ||
        friendThreadMeta?.[String(currentThreadId)]?.isFriendChat ||
        friendThreadMeta?.[String(currentThreadId)]?.friendId
    );

    useEffect(() => {
        const checkBrowserStatus = async () => {
            try {
                const currentEngine = localStorage.getItem("rie_browser_engine") || "default";
                setBrowserEngine(currentEngine);
                const status = await getBrowserStatus();
                setIsBrowserBinaryAvailable(!!status?.browser_binary?.available);
            } catch (e) {
                console.error("Failed checking browser status in header layout:", e);
            }
        };
        checkBrowserStatus();

        const handleEngineChange = () => checkBrowserStatus();
        const handleOpenPanelEvent = () => {
            setIsBrowserPanelOpen(true);
        };

        window.addEventListener("rie_browser_engine_change", handleEngineChange);
        window.addEventListener("rie_open_browser_panel", handleOpenPanelEvent);
        window.addEventListener("focus", checkBrowserStatus);
        return () => {
            window.removeEventListener("rie_browser_engine_change", handleEngineChange);
            window.removeEventListener("rie_open_browser_panel", handleOpenPanelEvent);
            window.removeEventListener("focus", checkBrowserStatus);
        };
    }, []);

    const [browserPanelWidth, setBrowserPanelWidth] = useState(65);
    const [isResizingPanel, setIsResizingPanel] = useState(false);
    const [terminalWidthPx, setTerminalWidthPx] = useState(500);
    const [isResizingTerminal, setIsResizingTerminal] = useState(false);
    const [swarmWidthPx, setSwarmWidthPx] = useState(380);
    const [isResizingSwarm, setIsResizingSwarm] = useState(false);
    const [activeSkillsList, setActiveSkillsList] = useState([]);
    const [isFullWindow, setIsFullWindow] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 1200);
    const isDragging = dragCounter > 0;
    const hasContent = Boolean(input?.trim() || attachedImage || isScreenAttached || attachedClipboardText || (attachedKnowledge && attachedKnowledge.length > 0) || (attachedFiles && attachedFiles.length > 0));
    const isNewChat = !messages || messages.length === 0;

    const chatContainerRef = useRef(null);
    const workspaceContainerRef = useRef(null);
    const terminalAsideRef = useRef(null);
    const swarmAsideRef = useRef(null);
    const [chatPanelWidthPx, setChatPanelWidthPx] = useState(800);

    useEffect(() => {
        if (!chatContainerRef.current) return;
        const observer = new ResizeObserver((entries) => {
            for (let entry of entries) {
                if (entry.contentRect) {
                    setChatPanelWidthPx(entry.contentRect.width);
                }
            }
        });
        observer.observe(chatContainerRef.current);
        return () => observer.disconnect();
    }, []);

    const isCompactChat = chatPanelWidthPx < 520;

    const handleStartResize = (e) => {
        e.preventDefault();
        setIsResizingPanel(true);
    };

    const handleStartTerminalResize = (e) => {
        e.preventDefault();
        setIsResizingTerminal(true);
    };

    const handleStartSwarmResize = (e) => {
        e.preventDefault();
        setIsResizingSwarm(true);
    };

    useEffect(() => {
        if (!isResizingTerminal) return;

        const prevCursor = document.body.style.cursor;
        const prevUserSelect = document.body.style.userSelect;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const handleMouseMove = (e) => {
            const containerRect = workspaceContainerRef.current?.getBoundingClientRect();
            const containerWidth = containerRect ? containerRect.width : window.innerWidth;
            const containerRight = containerRect ? containerRect.right : window.innerWidth;
            const terminalRight = terminalAsideRef.current
                ? terminalAsideRef.current.getBoundingClientRect().right
                : containerRight;

            const minChatWidthPx = 320;
            const minTerminalWidthPx = 240;
            const browserUsedPx = isBrowserPanelOpen ? (containerWidth * (browserPanelWidth / 100)) + 6 : 0;
            const maxTerminalWidthPx = Math.max(
                minTerminalWidthPx,
                containerWidth - minChatWidthPx - browserUsedPx - 6
            );

            const newWidth = Math.min(
                maxTerminalWidthPx,
                Math.max(minTerminalWidthPx, terminalRight - e.clientX)
            );
            setTerminalWidthPx(Math.round(newWidth));
        };

        const handleMouseUp = () => {
            setIsResizingTerminal(false);
        };

        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        return () => {
            document.body.style.cursor = prevCursor;
            document.body.style.userSelect = prevUserSelect;
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isResizingTerminal, isBrowserPanelOpen, browserPanelWidth]);

    useEffect(() => {
        if (!isResizingPanel) return;

        const handleMouseMove = (e) => {
            const containerRect = workspaceContainerRef.current?.getBoundingClientRect();
            const containerWidth = containerRect ? containerRect.width : window.innerWidth;
            const containerRight = containerRect ? containerRect.right : window.innerWidth;
            const mouseX = e.clientX;
            const minChatWidthPx = 320;
            const minBrowserWidthPx = 320;

            let maxBrowserPercent = Math.max(20, ((containerWidth - minChatWidthPx - 6) / containerWidth) * 100);
            let minBrowserPercent = Math.min(80, (minBrowserWidthPx / containerWidth) * 100);

            let newPercent = ((containerRight - mouseX) / containerWidth) * 100;
            if (newPercent < minBrowserPercent) newPercent = minBrowserPercent;
            if (newPercent > maxBrowserPercent) newPercent = maxBrowserPercent;
            setBrowserPanelWidth(newPercent);
        };

        const handleMouseUp = () => {
            setIsResizingPanel(false);
        };

        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isResizingPanel]);

    useEffect(() => {
        if (!isResizingSwarm) return;

        const prevCursor = document.body.style.cursor;
        const prevUserSelect = document.body.style.userSelect;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const handleMouseMove = (e) => {
            const containerRect = workspaceContainerRef.current?.getBoundingClientRect();
            const containerWidth = containerRect ? containerRect.width : window.innerWidth;
            const containerRight = containerRect ? containerRect.right : window.innerWidth;
            const swarmRight = swarmAsideRef.current
                ? swarmAsideRef.current.getBoundingClientRect().right
                : containerRight;

            const minChatWidthPx = 320;
            const minSwarmWidthPx = 280;
            const maxSwarmWidthPx = Math.max(minSwarmWidthPx, containerWidth - minChatWidthPx - 6);

            const newWidth = Math.min(
                maxSwarmWidthPx,
                Math.max(minSwarmWidthPx, swarmRight - e.clientX)
            );
            setSwarmWidthPx(Math.round(newWidth));
        };

        const handleMouseUp = () => {
            setIsResizingSwarm(false);
        };

        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        return () => {
            document.body.style.cursor = prevCursor;
            document.body.style.userSelect = prevUserSelect;
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isResizingSwarm]);

    const fetchSwarmStatus = async (showSpinner = false) => {
        if (showSpinner) setIsRefreshingSwarm(true);
        try {
            const data = await getSwarmAgents(30);
            if (data) {
                setSwarmData({
                    jobs: Array.isArray(data.jobs) ? data.jobs : [],
                    subchats: Array.isArray(data.subchats) ? data.subchats : [],
                    running_count: Number(data.running_count || 0),
                });
            }
        } catch (err) {
            console.debug('Failed fetching swarm agents:', err);
        } finally {
            if (showSpinner) setIsRefreshingSwarm(false);
        }
    };

    const handleCancelSwarmJob = async (jobId) => {
        if (!jobId) return;
        try {
            if (onCancelSubAgent) {
                onCancelSubAgent(jobId);
            } else {
                await cancelLiveJob(jobId);
            }
        } catch (err) {
            console.error('Failed to cancel swarm job:', err);
        } finally {
            setTimeout(() => fetchSwarmStatus(false), 300);
        }
    };

    const handleCancelSwarmSubchat = async (subchatId) => {
        if (!subchatId) return;
        try {
            await cancelSubchat(subchatId);
        } catch (err) {
            console.error('Failed to stop swarm subagent:', err);
        } finally {
            setTimeout(() => fetchSwarmStatus(false), 300);
        }
    };

    const mergedSwarm = useMemo(() => {
        const jobMap = new Map();
        const subchatMap = new Map();

        for (const job of swarmData.jobs || []) {
            if (job?.job_id) jobMap.set(job.job_id, job);
        }
        for (const subchat of swarmData.subchats || []) {
            if (subchat?.id) subchatMap.set(subchat.id, subchat);
        }

        const collectFromMessages = (threadId, msgList) => {
            if (!Array.isArray(msgList)) return;
            for (const msg of msgList) {
                for (const block of msg?.blocks || []) {
                    if (block?.type === 'voice_subagent' && block.job_id) {
                        const existing = jobMap.get(block.job_id);
                        if (!existing) {
                            jobMap.set(block.job_id, {
                                job_id: block.job_id,
                                thread_id: threadId || null,
                                task: block.task || 'Background subagent task',
                                status: block.status || 'running',
                                mode: 'background',
                                started_at: msg.timestamp || new Date().toISOString(),
                                events: Array.isArray(block.events)
                                    ? block.events.map((e) => (typeof e === 'string' ? { message: e } : e))
                                    : block.latest_event
                                        ? [{ message: block.latest_event }]
                                        : [],
                                result: block.result || null,
                            });
                        } else if (block.status === 'running' && existing.status !== 'running') {
                            // keep server status if already completed/cancelled
                        }
                    } else if (block?.type === 'subagent') {
                        const sid = block.subchatId || (block.id ? (String(block.id).startsWith('subchat_') ? block.id : `subchat_${block.id}`) : null);
                        if (!sid) continue;
                        const existing = subchatMap.get(sid);
                        if (!existing) {
                            subchatMap.set(sid, {
                                id: sid,
                                parent_thread_id: threadId || null,
                                title: block.description || block.name || 'Subagent task',
                                subagent_type: block.name || 'subagent',
                                subagent_status: block.status || 'running',
                                updated_at: msg.timestamp || new Date().toISOString(),
                            });
                        } else if (!existing.subagent_status && block.status) {
                            subchatMap.set(sid, { ...existing, subagent_status: block.status });
                        }
                    }
                }
            }
        };

        for (const [tid, threadMsgs] of Object.entries(sessionsByThread || {})) {
            collectFromMessages(tid, threadMsgs);
        }
        collectFromMessages(currentThreadId, messages);

        const jobs = Array.from(jobMap.values());
        const subchats = Array.from(subchatMap.values());
        const runningCount =
            jobs.filter((j) => j.status === 'running' || j.status === 'queued').length +
            subchats.filter((s) => s.subagent_status === 'running').length;

        return { jobs, subchats, runningCount };
    }, [swarmData, sessionsByThread, currentThreadId, messages]);

    const runningSwarmCount = mergedSwarm.runningCount;

    useEffect(() => {
        fetchSwarmStatus(false);
        const intervalMs = isSwarmPanelOpen || isLoading || runningSwarmCount > 0 ? 2000 : 6000;
        const timer = setInterval(() => {
            fetchSwarmStatus(false);
        }, intervalMs);
        return () => clearInterval(timer);
    }, [isSwarmPanelOpen, isLoading, runningSwarmCount]);

    useEffect(() => {
        let isMounted = true;
        const handleResize = async () => {
            let maximized = false;
            try {
                if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
                    const { getCurrentWindow } = await import('@tauri-apps/api/window');
                    maximized = await getCurrentWindow().isMaximized();
                }
            } catch (_) { }
            if (isMounted) {
                setIsFullWindow(maximized || window.innerWidth >= 1200);
            }
        };
        handleResize();
        window.addEventListener('resize', handleResize);
        return () => {
            isMounted = false;
            window.removeEventListener('resize', handleResize);
        };
    }, []);

    const PRIMARY_RAIL_WIDTH = 48;
    const secondarySidebarWidth = isFullWindow ? 272 : 224;
    const currentSidebarWidth = isSidebarCollapsed
        ? PRIMARY_RAIL_WIDTH
        : PRIMARY_RAIL_WIDTH + secondarySidebarWidth;

    useEffect(() => {
        if (!currentThreadId) {
            setActiveSkillsList([]);
            return;
        }
        fetchActiveSkills(currentThreadId, projectRoot)
            .then((data) => setActiveSkillsList(data))
            .catch(() => { });
    }, [currentThreadId, projectRoot]);

    const attachImageFile = (file) => {
        if (!file || !file.type?.startsWith("image/")) return;
        const reader = new FileReader();
        reader.onload = (re) => {
            setAttachedImage(re.target?.result || null);
        };
        reader.readAsDataURL(file);
    };

    const terminalScrollRef = useRef(null);
    const terminalBottomRef = useRef(null);

    useLayoutEffect(() => {
        if (!isTerminalOpen) return;
        terminalBottomRef.current?.scrollIntoView({ block: 'end', behavior: 'instant' });
        const el = terminalScrollRef.current;
        if (el) {
            el.scrollTop = el.scrollHeight;
        }
    }, [terminalLogs, isTerminalOpen]);



    return (
        <div className="w-full h-full flex flex-col bg-neutral-950 text-neutral-100 overflow-hidden">
            {/* Title Bar */}
            <header
                data-tauri-drag-region
                className="h-12 flex items-center justify-between px-4 bg-neutral-900 border-b border-neutral-800 shrink-0 select-none"
            >
                {/* Left: Logo + Title (+ Pipe, Add & History Buttons only when sidebar closed) */}
                <div data-tauri-drag-region className="flex items-center gap-2 w-[33.3%]">
                    <div className="flex items-center gap-2 select-none shrink-0">
                        <img src={logo} alt="Rie-AI" className="h-5 w-5 object-contain" />
                        <span className="text-sm font-semibold text-neutral-200">Rie-AI</span>
                    </div>

                </div>

                {/* Center: Action Icons */}
                <div data-tauri-drag-region className="flex items-center gap-1 w-[33.3%] justify-center" />

                {/* Right: Window Controls */}
                <div data-tauri-drag-region className="flex items-center gap-1 w-[33.3%] justify-end">
                    <button
                        onClick={onToggleTerminal}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`p-2 rounded-lg transition-colors ${isTerminalOpen ? 'bg-neutral-700 text-white' : 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200'}`}
                        title="Terminal"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="4 17 10 11 4 5"></polyline>
                            <line x1="12" y1="19" x2="20" y2="19"></line>
                        </svg>
                    </button>
                    {(() => {
                        const isBrowserDisabled = browserEngine !== "camoufox" || !isBrowserBinaryAvailable;
                        const browserTitle = browserEngine !== "camoufox"
                            ? "Camoufox workspace disabled (Default Windows engine selected in Settings)"
                            : !isBrowserBinaryAvailable
                                ? "Camoufox workspace disabled (Browser binary not downloaded yet)"
                                : "Live Camoufox Stealth Browser Workspace";
                        return (
                            <button
                                onClick={() => {
                                    if (!isBrowserDisabled) setIsBrowserPanelOpen(prev => !prev);
                                }}
                                disabled={isBrowserDisabled}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`p-2 rounded-lg transition-colors ${isBrowserDisabled
                                    ? 'text-neutral-600 opacity-35 cursor-not-allowed'
                                    : isBrowserPanelOpen
                                        ? 'bg-neutral-700 text-white'
                                        : 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200'
                                    }`}
                                title={browserTitle}
                            >
                                <Globe size={16} />
                            </button>
                        );
                    })()}
                    <button
                        onClick={() => setIsSwarmPanelOpen(prev => !prev)}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`relative p-2 rounded-lg transition-colors ${isSwarmPanelOpen
                            ? 'bg-neutral-700 text-white'
                            : runningSwarmCount > 0
                                ? 'text-emerald-400 hover:bg-neutral-800 hover:text-emerald-300'
                                : 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200'
                            }`}
                        title={
                            runningSwarmCount > 0
                                ? `Swarm (${runningSwarmCount} background subagent${runningSwarmCount === 1 ? '' : 's'} running)`
                                : "Swarm (Background Subagents)"
                        }
                    >
                        <Network size={16} />
                        {runningSwarmCount > 0 && (
                            <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-emerald-500 text-neutral-950 text-[9px] font-bold flex items-center justify-center shadow-[0_0_8px_rgba(16,185,129,0.6)]">
                                {runningSwarmCount}
                            </span>
                        )}
                    </button>
                    <button
                        onClick={onToggleFloating}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="p-2 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 transition-colors"
                        title="Switch to Floating Mode"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6" />
                            <path d="M15 13l5 5" />
                            <path d="M20 13v5h-5" />
                        </svg>
                    </button>
                    <button
                        onClick={onOpenSettings}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="p-2 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 transition-colors"
                        title="Settings"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.47a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"></path>
                            <circle cx="12" cy="12" r="3"></circle>
                        </svg>
                    </button>

                    <div className="h-4 w-[2px] bg-neutral-800 mx-1" />

                    <ScheduleNotificationsBell
                        notifications={scheduleNotifications}
                        unreadCount={scheduleUnreadCount}
                        onMarkRead={onScheduleMarkRead}
                        onMarkAllRead={onScheduleMarkAllRead}
                        onOpenChat={onScheduleOpenChat}
                        apiStatus={apiStatus}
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


                    <div className="h-4 w-[2px] bg-neutral-800 mx-1" />

                    <button
                        onClick={onMinimize}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="p-2 rounded-lg text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200 transition-colors"
                        title="Minimize"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                    </button>
                    <button
                        onClick={() => setShowExitConfirm(true)}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="p-2 rounded-lg text-neutral-400 hover:bg-red-500/20 hover:text-red-400 transition-colors"
                        title="Close"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                </div>
            </header>

            {/* Main Content */}
            <div className="flex flex-1 min-h-0 overflow-hidden">
                {/* Primary + Secondary Sidebar */}
                <motion.aside
                    initial={false}
                    animate={{ width: currentSidebarWidth }}
                    transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                    className="flex flex-col shrink-0 overflow-hidden h-full z-20"
                >
                    <HistorySidebar
                        isOpen={!isSidebarCollapsed}
                        isCollapsed={isSidebarCollapsed}
                        onClose={() => setIsSidebarCollapsed(true)}
                        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
                        onExpand={() => setIsSidebarCollapsed(false)}
                        onSelectThread={onSelectThread}
                        onDeleteThread={onDeleteThread}
                        onNewChat={onNewChat}
                        currentThreadId={currentThreadId}
                        streamingThreads={streamingThreads}
                        windowMode="normal"
                        friends={friends}
                        friendThreadMeta={friendThreadMeta}
                        onStartFriendChat={onStartFriendChat}
                        connectionRequests={connectionRequests}
                        onAcceptConnectionRequest={onAcceptConnectionRequest}
                        onDeclineConnectionRequest={onDeclineConnectionRequest}
                        sessionsByThread={sessionsByThread}
                        apiStatus={apiStatus}
                    />
                </motion.aside>

                {/* Split Workspace: Chat Area + Browser Panel */}
                <div ref={workspaceContainerRef} className="flex flex-1 min-w-0 min-h-0 h-full overflow-hidden">
                    {/* Chat Area */}
                    <div
                        ref={chatContainerRef}
                        className={`flex flex-1 flex-col min-w-[320px] bg-neutral-950 relative ${isBrowserPanelOpen ? "border-r border-neutral-800/80" : ""}`}
                    >
                        {/* Messenger Direct Header */}
                        {activeFriendMeta?.isFriendChat && (
                            <div className="shrink-0 px-5 py-3.5 bg-neutral-900/90 border-b border-neutral-800/90 backdrop-blur-md flex items-center justify-between gap-3 select-none z-10">
                                <div className="flex items-center gap-3.5 min-w-0">
                                    <div className="relative shrink-0">
                                        <div className="w-9 h-9 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center font-bold text-xs uppercase shadow-xs">
                                            {(activeFriendMeta.friendEmail || activeFriendMeta.friendName || "P").substring(0, 2)}
                                        </div>
                                        <span className="absolute -bottom-0.5 -right-0.5 flex h-2.5 w-2.5">
                                            {activeFriendMeta.isOnline && (
                                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                            )}
                                            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 border-2 border-neutral-900 ${activeFriendMeta.isOnline ? "bg-emerald-500" : "bg-neutral-600"}`} />
                                        </span>
                                    </div>
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2">
                                            <span className="text-sm font-semibold text-neutral-100 truncate">
                                                {activeFriendMeta.friendEmail || activeFriendMeta.friendName || "Peer Connection"}
                                            </span>
                                            {activeFriendMeta.deviceName && (
                                                <span className="text-[10px] text-emerald-300 font-mono bg-emerald-950/60 border border-emerald-500/25 px-1.5 py-0.5 rounded shrink-0">
                                                    💻 {activeFriendMeta.deviceName}
                                                </span>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-1.5 text-[11px] text-neutral-400 mt-0.5">
                                            <span className={`font-medium ${activeFriendMeta.isOnline ? "text-emerald-400" : "text-neutral-500"}`}>
                                                {activeFriendMeta.isOnline ? "Online" : "Offline"}
                                            </span>
                                            <span className="text-neutral-600">•</span>
                                            <span>AI Mediated Connection</span>
                                        </div>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const matchedFriend = (friends || []).find((f) => f.id === activeFriendMeta.friendId);
                                            if (matchedFriend) {
                                                onStartFriendChat(matchedFriend, true);
                                            }
                                        }}
                                        className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-750 text-neutral-200 hover:text-white border border-neutral-700/60 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                                        title="Start a fresh chat thread with this connection"
                                    >
                                        <Plus size={14} />
                                        <span>New Thread</span>
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Messages */}
                        {!isNewChat || voiceControls ? (
                            <main className={`flex-1 min-h-0 transition-transform duration-300 py-4 ${isBrowserPanelOpen ? "px-3" : (!isSidebarCollapsed ? "px-4" : "px-12")} overflow-y-auto overflow-x-hidden custom-scrollbar`}>
                                <div className="max-w-3xl mx-auto w-full space-y-3">
                                    <KnowledgeChatBanner attachedKnowledge={attachedKnowledge} />
                                    <SkillsChatBanner activeSkills={activeSkillsList} />
                                    {isNewChat && voiceControls && <div className="py-12 text-center">
                                        <h2 className="text-base font-medium text-neutral-200">Your voice, in this chat</h2>
                                        <p className="mt-2 text-sm text-neutral-500">Your conversation and tool activity will appear here.</p>
                                    </div>}
                                    <AnimatePresence>
                                        {messages.map((m) => {
                                            if (m.from === 'bot' && (!m.blocks || m.blocks.length === 0) && (!m.text || !m.text.trim())) {
                                                return null;
                                            }
                                            return (
                                                <motion.div
                                                    key={m.id}
                                                    initial={{ opacity: 0, y: 10 }}
                                                    animate={{ opacity: 1, y: 0 }}
                                                    className={`flex flex-col ${m.from === 'user' ? 'items-end' : 'items-start'} w-full group`}
                                                >
                                                    <div className={`flex items-end gap-2 min-w-0 w-full ${m.from === 'user' ? 'justify-end' : ''}`}>

                                                        {m.from === 'user' && m.error && (
                                                            <div className="flex items-center gap-1.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity mb-2">
                                                                <button
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        onOpenMessageInNewChat?.(m);
                                                                    }}
                                                                    className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-800 transition-colors"
                                                                    title="Branch to new chat with history"
                                                                >
                                                                    <GitBranch size={14} />
                                                                </button>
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
                                                            </div>
                                                        )}
                                                        {m.from === 'user' && !m.error && (
                                                            <div className="flex items-center gap-1.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity mb-2">
                                                                <button
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        onOpenMessageInNewChat?.(m);
                                                                    }}
                                                                    className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-800 transition-colors"
                                                                    title="Branch to new chat with history"
                                                                >
                                                                    <GitBranch size={14} />
                                                                </button>
                                                            </div>
                                                        )}

                                                        <div className={`min-w-0 max-w-full break-words overflow-x-hidden shadow-sm transition-all ${m.from === 'user'
                                                            ? `rounded-2xl rounded-br-sm px-4 py-2.5 text-[13.5px] leading-relaxed ${m.error ? 'border border-red-500/40 bg-red-950/25 text-red-100' : 'bg-neutral-800/90 text-neutral-100 border border-neutral-700/60 shadow-neutral-950/20 backdrop-blur-sm'}`
                                                            : 'text-[13.5px] leading-relaxed text-neutral-100'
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
                                                                <div className="mb-2 rounded-lg bg-emerald-500/5 border border-emerald-500/10 p-2.5">
                                                                    <div className="flex items-center gap-2 mb-1.5 opacity-80">
                                                                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-emerald-400">
                                                                            <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
                                                                            <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                                                                        </svg>
                                                                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Clipboard Content</span>
                                                                    </div>
                                                                    <p className="text-[11px] text-neutral-300 line-clamp-4 leading-relaxed font-mono italic">
                                                                        {m.clipboard}
                                                                    </p>
                                                                </div>
                                                            )}
                                                            {m.from === 'bot' ? (
                                                                <div className="flex flex-col gap-2">
                                                                    {renderMessageBlocks(
                                                                        m.blocks || [{ type: 'text', text: m.text }],
                                                                        toolTooltipPlacement,
                                                                        Boolean(m.isPartial) || m.id === streamingBotMessageId,
                                                                        onAnswerQuestion || ((_id, text) => onSend(text)),
                                                                        onCancelSubAgent,
                                                                        onSend,
                                                                        openSubchat
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                m.text
                                                            )}
                                                        </div>
                                                    </div>
                                                    <span className={`mt-1 px-1 text-[10px] font-medium tracking-wide select-none ${m.error ? 'text-red-400' : 'text-neutral-500'}`}>
                                                        {m.from === 'user' ? 'You' : 'Assistant'} {m.error && '• Failed'}
                                                    </span>
                                                </motion.div>
                                            );
                                        })}
                                    </AnimatePresence>
                                    {shouldShowThinkingShimmer && (
                                        <motion.div
                                            initial={{ opacity: 0, y: 4 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            transition={{ duration: 0.2 }}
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
                                    {pendingAction && (
                                        <HITLApproval
                                            hitl={pendingAction}
                                            onDecision={onActionDecision}
                                        />
                                    )}

                                    <div className={`${voiceControls ? "h-2" : "h-28"} w-2`}>

                                    </div>
                                </div>
                                <div ref={messagesEndRef} />
                            </main>
                        ) : (
                            <main className={`flex-1 min-h-0 flex flex-col items-center justify-center p-6 overflow-y-auto custom-scrollbar pb-28 ${isBrowserPanelOpen ? "px-3" : (!isSidebarCollapsed ? "px-12" : "px-12")}`}>
                                <div className="w-full max-w-3xl mx-auto flex flex-col justify-center py-4">
                                    <motion.div
                                        initial={{ opacity: 0, y: -10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        className="flex flex-col items-center text-center mb-6 space-y-1.5 select-none"
                                    >
                                        <h1 className={`font-bold text-white font-sans tracking-tight ${chatPanelWidthPx < 480
                                            ? 'text-xl'
                                            : chatPanelWidthPx < 640
                                                ? 'text-2xl'
                                                : 'text-3xl'
                                            }`}>
                                            How can I help you today?
                                        </h1>

                                        <p className="text-xs sm:text-sm text-neutral-400/90 max-w-md">
                                            Select a quick action below or ask Rie-AI to schedule, search, write, or build.
                                        </p>
                                    </motion.div>

                                    {/* 4 Scenario Cards */}
                                    <motion.div
                                        initial={{ opacity: 0, y: 10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        transition={{ delay: 0.05 }}
                                        className={`grid gap-2.5 w-full mb-6 ${chatPanelWidthPx < 400
                                            ? 'grid-cols-2'
                                            : chatPanelWidthPx < 640
                                                ? 'grid-cols-2'
                                                : 'grid-cols-4'
                                            }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setInput("Search the web or research a topic");
                                                textareaRef?.current?.focus();
                                            }}
                                            className={`group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-teal-500/30 transition-all duration-200 cursor-pointer text-left flex ${chatPanelWidthPx < 400
                                                ? 'flex-row items-center gap-3 min-h-[3.25rem] p-3'
                                                : 'flex-col justify-between min-h-[5.75rem] p-3.5 gap-2.5'
                                                } shadow-md hover:shadow-teal-500/10 hover:-translate-y-0.5`}
                                        >
                                            <div className="w-7 h-7 rounded-full bg-teal-950/80 border border-teal-500/40 text-teal-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                                                <Search size={16} />
                                            </div>
                                            <span className="text-[11.5px] sm:text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-snug font-sans">
                                                Search the web & research topics
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setInput("Schedule a task or set a reminder");
                                                textareaRef?.current?.focus();
                                            }}
                                            className={`group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-purple-500/30 transition-all duration-200 cursor-pointer text-left flex ${chatPanelWidthPx < 400
                                                ? 'flex-row items-center gap-3 min-h-[3.25rem] p-3'
                                                : 'flex-col justify-between min-h-[5.75rem] p-3.5 gap-2.5'
                                                } shadow-md hover:shadow-purple-500/10 hover:-translate-y-0.5`}
                                        >
                                            <div className="w-7 h-7 rounded-full bg-purple-950/80 border border-purple-500/40 text-purple-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                                                <CalendarDays size={16} />
                                            </div>
                                            <span className="text-[11.5px] sm:text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-snug font-sans">
                                                Schedule tasks & set reminders
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setInput("Draft an article, email, or summary");
                                                textareaRef?.current?.focus();
                                            }}
                                            className={`group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-emerald-500/30 transition-all duration-200 cursor-pointer text-left flex ${chatPanelWidthPx < 400
                                                ? 'flex-row items-center gap-3 min-h-[3.25rem] p-3'
                                                : 'flex-col justify-between min-h-[5.75rem] p-3.5 gap-2.5'
                                                } shadow-md hover:shadow-emerald-500/10 hover:-translate-y-0.5`}
                                        >
                                            <div className="w-7 h-7 rounded-full bg-emerald-950/80 border border-emerald-500/40 text-emerald-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                                                <PenLine size={16} />
                                            </div>
                                            <span className="text-[11.5px] sm:text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-snug font-sans">
                                                Draft content, emails & summaries
                                            </span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setInput("Build a feature, tool, or script");
                                                textareaRef?.current?.focus();
                                            }}
                                            className={`group relative rounded-xl bg-neutral-900/60 hover:bg-neutral-900 border border-neutral-800/80 hover:border-amber-500/30 transition-all duration-200 cursor-pointer text-left flex ${chatPanelWidthPx < 400
                                                ? 'flex-row items-center gap-3 min-h-[3.25rem] p-3'
                                                : 'flex-col justify-between min-h-[5.75rem] p-3.5 gap-2.5'
                                                } shadow-md hover:shadow-amber-500/10 hover:-translate-y-0.5`}
                                        >
                                            <div className="w-7 h-7 rounded-full bg-amber-950/80 border border-amber-500/40 text-amber-400 flex items-center justify-center group-hover:scale-110 transition-transform shrink-0">
                                                <Hammer size={16} />
                                            </div>
                                            <span className="text-[11.5px] sm:text-xs font-medium text-neutral-300 group-hover:text-white transition-colors leading-snug font-sans">
                                                Build apps, tools & automate code
                                            </span>
                                        </button>
                                    </motion.div>
                                </div>
                            </main>
                        )}

                        {/* Input Area */}
                        {voiceControls ? (
                            <footer className="w-full shrink-0 bg-neutral-950 px-4 py-3 flex justify-center items-center">
                                <VoiceControls {...voiceControls} />
                            </footer>
                        ) : <footer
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
                                const files = e.dataTransfer.files;
                                if (files && files.length > 0) {
                                    const file = files[0];
                                    if (file.type.startsWith("image/")) {
                                        attachImageFile(file);
                                    }
                                }
                            }}
                            className={`py-3 absolute bottom-0 left-0 w-full z-10 transition-all ${chatPanelWidthPx < 420 ? "px-2" : chatPanelWidthPx < 580 ? "px-3" : chatPanelWidthPx < 760 ? "px-4" : !isSidebarCollapsed ? "px-6" : "px-10 xl:px-16"}`}
                        >
                            <div className="w-full max-w-xl xl:max-w-3xl mx-auto">
                                <div className={`w-full rounded-2xl bg-neutral-900 border ${activeFriendMeta?.isFriendChat
                                    ? "border-emerald-500/40 focus-within:border-emerald-400 focus-within:ring-1 focus-within:ring-emerald-500/20 shadow-emerald-950/20"
                                    : "border-neutral-800/90 focus-within:border-neutral-700/80"
                                    } shadow-2xl px-3.5 py-1.5 flex flex-col gap-2.5 transition-all`}>
                                    {/* Inline Attachments (if any attached) */}
                                    {(attachedImage || isScreenAttached || projectRoot || attachedClipboardText || (attachedKnowledge && attachedKnowledge.length > 0) || attachedFiles.length > 0) && (
                                        <div className="flex items-center gap-2 flex-wrap px-1">
                                            <AnimatePresence>
                                                {attachedImage && (
                                                    <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} className="relative flex items-center gap-1 shrink-0">
                                                        <div className="h-6 w-6 overflow-hidden rounded border border-neutral-700">
                                                            <img src={attachedImage} alt="Preview" className="h-full w-full object-cover" />
                                                        </div>
                                                        <button onClick={() => setAttachedImage(null)} className="text-neutral-400 hover:text-red-400 text-xs">×</button>
                                                    </motion.div>
                                                )}
                                                {isScreenAttached && (
                                                    <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} className="flex items-center gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-400 shrink-0">
                                                        <span>@screen</span>
                                                        <button onClick={() => setIsScreenAttached(false)} className="text-emerald-400/60 hover:text-emerald-400">×</button>
                                                    </motion.div>
                                                )}
                                                {projectRoot && (
                                                    <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[11px] text-amber-400 max-w-[160px] truncate shrink-0">
                                                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-amber-400">
                                                            <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
                                                        </svg>
                                                        <span className="truncate">@{projectRootChip}</span>
                                                        <button onClick={() => { setProjectRoot(null); setProjectRootChip(null); }} className="text-amber-400/60 hover:text-amber-400 ml-0.5">×</button>
                                                    </motion.div>
                                                )}
                                                {attachedClipboardText && (
                                                    <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} className="flex items-center gap-1.5 rounded-lg bg-pink-500/10 border border-pink-500/20 px-2 py-0.5 text-[11px] text-pink-400 shrink-0">
                                                        <span>@clipboard</span>
                                                        <button onClick={() => setAttachedClipboardText(null)} className="text-pink-400/60 hover:text-pink-400">×</button>
                                                    </motion.div>
                                                )}
                                                {attachedFiles.length > 0 && attachedFiles.map((file, idx) => (
                                                    <motion.div key={`file-${file.name}-${idx}`} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} className="flex items-center gap-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 text-[11px] text-cyan-400 max-w-[120px] truncate shrink-0">
                                                        <span>@{file.name}</span>
                                                        <button onClick={() => onRemoveAttachedFile?.(idx)} className="text-cyan-400/60 hover:text-cyan-400">×</button>
                                                    </motion.div>
                                                ))}
                                                <KnowledgeAttachmentChips attachedKnowledge={attachedKnowledge} onDetach={onDetachKnowledge} variant="compact" />
                                            </AnimatePresence>
                                        </div>
                                    )}

                                    <>
                                        {/* Textarea */}
                                        <div className="relative flex items-center">
                                            <textarea
                                                ref={textareaRef}
                                                rows={1}
                                                value={input}
                                                onChange={(e) => setInput(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && !e.shiftKey) {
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
                                                                attachImageFile(file);
                                                            }
                                                            break;
                                                        }
                                                    }
                                                }}
                                                placeholder={
                                                    activeFriendMeta?.isFriendChat
                                                        ? `Ask Rie or query ${activeFriendMeta.deviceName || activeFriendMeta.friendName || "Peer"}...`
                                                        : (isNewChat ? 'Do anything' : 'Type a message...')
                                                }
                                                className="w-full resize-none bg-transparent px-1 py-1 text-sm text-neutral-100 placeholder:text-neutral-500 outline-none max-h-[220px] custom-scrollbar font-sans"
                                                disabled={isLoading}
                                            />
                                        </div>

                                        {/* Bottom bar */}
                                        <div className="flex items-center justify-between pt-2 border-t border-neutral-800/60 gap-1.5 min-w-0">
                                            <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                                                <div className="relative shrink-0">
                                                    <button
                                                        ref={attachmentBtnRef}
                                                        type="button"
                                                        onClick={() => setIsAttachmentPopoverOpen(!isAttachmentPopoverOpen)}
                                                        disabled={isLoading || isCapturing}
                                                        className={`p-1.5 rounded-lg transition-colors ${isAttachmentPopoverOpen
                                                            ? "bg-neutral-700/80 text-white"
                                                            : "text-neutral-400 hover:text-white hover:bg-neutral-800"
                                                            } disabled:opacity-50`}
                                                        title="Attach"
                                                    >
                                                        {isCapturing ? (
                                                            <div className="h-4 w-4 animate-spin rounded-full border-2 border-neutral-400 border-t-transparent" />
                                                        ) : (
                                                            <Paperclip size={16} />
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

                                                {!isConnectionChat && (
                                                    <div className="flex items-center gap-1 shrink-0">
                                                        <ModeToggle
                                                            chatMode={chatMode}
                                                            setChatMode={setChatMode}
                                                            speedMode={speedMode}
                                                            setSpeedMode={setSpeedMode}
                                                            provider={provider}
                                                        />
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                                                {!isConnectionChat && (
                                                    <>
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
                                                            onOpenSettings={onOpenSettings}
                                                            onUpdateSetting={onUpdateSetting}
                                                        />
                                                    </>
                                                )}

                                                {/* Unified Action Button */}
                                                <AnimatePresence mode="wait" initial={false}>
                                                    {isLoading ? (
                                                        <motion.button
                                                            key="btn-loading"
                                                            initial={{ scale: 0.8, opacity: 0 }}
                                                            animate={{ scale: 1, opacity: 1 }}
                                                            exit={{ scale: 0.8, opacity: 0 }}
                                                            transition={{ duration: 0.12 }}
                                                            type="button"
                                                            onClick={() => onCancel?.()}
                                                            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-red-500/20 text-red-400 hover:bg-red-500/30 border border-red-500/30 active:scale-95 transition-all cursor-pointer"
                                                            title="Stop generating"
                                                        >
                                                            <Square size={11} fill="currentColor" />
                                                        </motion.button>
                                                    ) : hasContent ? (
                                                        <motion.button
                                                            key="btn-send"
                                                            initial={{ scale: 0.8, opacity: 0 }}
                                                            animate={{ scale: 1, opacity: 1 }}
                                                            exit={{ scale: 0.8, opacity: 0 }}
                                                            transition={{ duration: 0.12 }}
                                                            type="button"
                                                            onClick={onSend}
                                                            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 active:scale-95 shadow-sm transition-all cursor-pointer ${activeFriendMeta?.isFriendChat
                                                                ? "bg-emerald-500 text-neutral-950 hover:bg-emerald-400 font-bold shadow-emerald-950/40"
                                                                : "bg-white text-neutral-900 hover:bg-neutral-200"
                                                                }`}
                                                            title="Send message (Enter)"
                                                        >
                                                            <ArrowUp size={15} strokeWidth={2.5} />
                                                        </motion.button>
                                                    ) : activeFriendMeta?.isFriendChat ? (
                                                        <div
                                                            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-neutral-500 bg-neutral-800/40 opacity-50 cursor-not-allowed select-none"
                                                            title="Type a message to send"
                                                        >
                                                            <ArrowUp size={15} strokeWidth={2} />
                                                        </div>
                                                    ) : (
                                                        <motion.button
                                                            key="btn-live-voice"
                                                            initial={{ scale: 0.8, opacity: 0 }}
                                                            animate={{ scale: 1, opacity: 1 }}
                                                            exit={{ scale: 0.8, opacity: 0 }}
                                                            transition={{ duration: 0.12 }}
                                                            type="button"
                                                            onClick={onToggleLiveVoice}
                                                            className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-neutral-400 hover:text-white hover:bg-neutral-800 active:scale-95 transition-all"
                                                            title="Voice conversation (Gemini Live)"
                                                        >
                                                            <Mic size={15} />
                                                        </motion.button>
                                                    )}
                                                </AnimatePresence>
                                            </div>
                                        </div>
                                    </>
                                </div>
                            </div>

                        </footer>}

                    </div>

                    {/* Draggable Terminal Divider Handle */}
                    {isTerminalOpen && (
                        <div
                            onMouseDown={handleStartTerminalResize}
                            className="w-1.5 hover:w-2 bg-neutral-800/80 hover:bg-emerald-500/80 cursor-col-resize h-full shrink-0 transition-colors z-30 flex items-center justify-center group"
                            title="Drag to resize terminal sidebar"
                        >
                            <div className="h-8 w-0.5 bg-neutral-600 group-hover:bg-emerald-200 rounded-full" />
                        </div>
                    )}

                    {/* Terminal Sidebar - real terminal look */}
                    <AnimatePresence>
                        {isTerminalOpen && (
                            <motion.aside
                                ref={terminalAsideRef}
                                initial={{ width: 0, opacity: 0 }}
                                animate={{ width: terminalWidthPx, opacity: 1 }}
                                exit={{ width: 0, opacity: 0 }}
                                transition={isResizingTerminal ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 30 }}
                                className="bg-[#0c0c0c] border-l border-neutral-800 flex flex-col overflow-hidden shrink-0"
                            >
                                {/* Terminal title bar */}
                                <div className="h-9 flex items-center justify-between px-3 bg-[#1a1a1a] border-b border-neutral-800 shrink-0">
                                    <div className="flex items-center gap-2">
                                        <div className="flex gap-1">
                                            <div className="h-2 w-2 rounded-full bg-[#ff5f56]" />
                                            <div className="h-2 w-2 rounded-full bg-[#ffbd2e]" />
                                            <div className="h-2 w-2 rounded-full bg-[#27c93f]" />
                                        </div>
                                        <span className="text-[10px] font-medium text-neutral-500 ml-1.5 font-mono">Terminal</span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                        <button
                                            onClick={onClearTerminal}
                                            className="p-1 rounded text-neutral-500 hover:bg-neutral-700/50 hover:text-neutral-300 transition-colors"
                                            title="Clear Terminal"
                                        >
                                            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                <path d="M3 6h18"></path>
                                                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                                                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                                            </svg>
                                        </button>
                                        <button
                                            onClick={onToggleTerminal}
                                            className="p-1 rounded text-neutral-500 hover:bg-neutral-700/50 hover:text-neutral-300 font-mono"
                                        >
                                            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                                <line x1="6" y1="6" x2="18" y2="18"></line>
                                            </svg>
                                        </button>
                                    </div>
                                </div>

                                    {/* Terminal output - single scroll, raw lines */}
                                    <div
                                        ref={terminalScrollRef}
                                        className="flex-1 overflow-y-auto overflow-x-auto custom-scrollbar p-3 font-mono text-[11px] leading-[1.45] text-[#d4d4d4] selection:bg-emerald-500/30"
                                        style={{ fontFamily: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, monospace" }}
                                    >
                                        {terminalLogs.length === 0 ? (
                                            <div className="flex h-full items-center justify-center text-neutral-600 text-xs">
                                                <span className="text-[#3d8b40]">$</span>
                                                <span className="terminal-cursor w-2 h-3 bg-[#3d8b40] ml-0.5 inline-block" />
                                            </div>
                                        ) : (
                                            <>
                                                {terminalLogs.map((log, i) => (
                                                    <div key={i} className="mb-1">
                                                        <div className="flex items-baseline gap-1 flex-wrap">
                                                            <span className="text-[#3d8b40] shrink-0">$</span>
                                                            <span className="text-[#d4d4d4] break-all">{log.command || "(command)"}</span>
                                                        </div>
                                                        {log.stdout && (
                                                            <pre className="mt-0 mb-0 whitespace-pre-wrap break-all text-[#d4d4d4] font-inherit text-inherit leading-[1.45]">{log.stdout}</pre>
                                                        )}
                                                        {log.stderr && (
                                                            <pre className="mt-0 mb-0 whitespace-pre-wrap break-all text-[#f14c4c] font-inherit text-inherit leading-[1.45]">{log.stderr}</pre>
                                                        )}
                                                        {log.status === 'ok' && !log.stdout && !log.stderr && (
                                                            <pre className="mt-0 mb-0 text-neutral-600 text-[10px]">(no output)</pre>
                                                        )}
                                                        {log.returncode !== undefined && (
                                                            <span className={`text-[10px] ${log.returncode === 0 ? 'text-neutral-600' : 'text-[#f14c4c]/80'}`}>
                                                                {" "}[exit {log.returncode}]
                                                            </span>
                                                        )}
                                                    </div>
                                                ))}
                                                <div className="flex items-center gap-0 mt-0.5">
                                                    <span className="text-[#3d8b40]">$</span>
                                                    <span className="terminal-cursor w-2 h-3 bg-[#3d8b40] ml-0.5 inline-block" />
                                                </div>
                                                <div ref={terminalBottomRef} className="h-0 w-0 shrink-0" aria-hidden />
                                            </>
                                        )}
                                    </div>
                            </motion.aside>
                        )}
                    </AnimatePresence>

                    {/* Draggable Divider Handle */}
                    {isBrowserPanelOpen && (
                        <div
                            onMouseDown={handleStartResize}
                            className="w-1.5 hover:w-2 bg-neutral-800/80 hover:bg-cyan-500/80 cursor-col-resize h-full shrink-0 transition-colors z-30 flex items-center justify-center group"
                            title="Drag to resize browser panel"
                        >
                            <div className="h-8 w-0.5 bg-neutral-600 group-hover:bg-cyan-200 rounded-full" />
                        </div>
                    )}

                    {/* Embedded Camoufox Browser Workspace Panel */}
                    <AnimatePresence>
                        {isBrowserPanelOpen && (
                            <motion.aside
                                initial={{ width: 0, opacity: 0 }}
                                animate={{ width: `${browserPanelWidth}%`, opacity: 1 }}
                                exit={{ width: 0, opacity: 0 }}
                                transition={isResizingPanel ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 30 }}
                                style={{ maxWidth: 'calc(100% - 326px)' }}
                                className="h-full bg-neutral-950 flex flex-col overflow-hidden shrink-0 min-w-0"
                            >
                                <LiveCamoufoxPanel threadId={currentThreadId} onClose={() => setIsBrowserPanelOpen(false)} />
                            </motion.aside>
                        )}
                    </AnimatePresence>

                    {/* Draggable Swarm Divider Handle */}
                    {isSwarmPanelOpen && (
                        <div
                            onMouseDown={handleStartSwarmResize}
                            className="w-1.5 hover:w-2 bg-neutral-800/80 hover:bg-emerald-500/80 cursor-col-resize h-full shrink-0 transition-colors z-30 flex items-center justify-center group"
                            title="Drag to resize swarm panel"
                        >
                            <div className="h-8 w-0.5 bg-neutral-600 group-hover:bg-emerald-200 rounded-full" />
                        </div>
                    )}

                    {/* Swarm Background Subagents Panel */}
                    <AnimatePresence>
                        {isSwarmPanelOpen && (
                            <motion.aside
                                ref={swarmAsideRef}
                                initial={{ width: 0, opacity: 0 }}
                                animate={{ width: swarmWidthPx, opacity: 1 }}
                                exit={{ width: 0, opacity: 0 }}
                                transition={isResizingSwarm ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 30 }}
                                className="h-full bg-neutral-950 border-l border-neutral-800 flex flex-col overflow-hidden shrink-0"
                            >
                                <SwarmPanel
                                    currentThreadId={currentThreadId}
                                    jobs={mergedSwarm.jobs}
                                    subchats={mergedSwarm.subchats}
                                    runningCount={runningSwarmCount}
                                    isRefreshing={isRefreshingSwarm}
                                    onRefresh={() => fetchSwarmStatus(true)}
                                    onCancelJob={handleCancelSwarmJob}
                                    onCancelSubchat={handleCancelSwarmSubchat}
                                    onOpenSubchat={openSubchat}
                                    onSelectThread={onSelectThread}
                                    onClose={() => setIsSwarmPanelOpen(false)}
                                />
                            </motion.aside>
                        )}
                    </AnimatePresence>
                </div>
            </div>
            <SubchatDrawer
                isOpen={isSubchatDrawerOpen}
                onClose={closeSubchatDrawer}
                subchatId={activeSubchatId}
                parentThreadId={activeSubchatParentId}
                initialTitle={activeSubchatTitle}
                initialType={activeSubchatType}
                onSwitchToFullChat={(id) => {
                    closeSubchatDrawer();
                    onSelectThread(id);
                }}
            />




            <ConfirmationModal
                isOpen={showExitConfirm}
                onClose={() => setShowExitConfirm(false)}
                onConfirm={onCloseApp}
                title="Exit Rie-AI?"
                message="Are you sure you want to close the application?"
                confirmText="Exit"
                type="warning"
            />

            <KnowledgePickerModal
                isOpen={isKnowledgePickerOpen}
                onClose={() => setIsKnowledgePickerOpen(false)}
                onSelect={(pack) => onAttachKnowledge(pack)}
                attachedIds={attachedKnowledge.map((k) => k.id)}
            />
        </div>
    );
}

export function SkillsChatBanner({ activeSkills = [] }) {
    if (!activeSkills?.length) return null;
    const names = activeSkills.map((s) => `${s.icon || '🧠'} ${s.name}`).join(', ');
    return (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100 flex items-center justify-between gap-3 mb-3 animate-in fade-in duration-300">
            <div>
                <span className="font-semibold">Active Instructions: </span>
                <span className="text-emerald-200/80">{names}</span>
            </div>
            <span className="text-[10px] text-emerald-400 font-semibold shrink-0 bg-emerald-950/40 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                Injected
            </span>
        </div>
    );
}
