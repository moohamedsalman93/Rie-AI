import React, { useState, useEffect, useCallback } from "react";
import InfoTooltip from "./InfoTooltip";
import {
  Globe,
  RefreshCw,
  CheckCircle2,
  Plus,
  ShieldCheck,
  Package,
  Cpu,
  Download,
  AlertTriangle,
  Loader2,
  Monitor,
  Eye,
  EyeOff,
  Sparkles,
  Trash2,
  Play,
  History,
  ChevronDown,
  ChevronUp,
  X
} from "../common/icons";
import {
  getBrowserStatus,
  getBrowserSessions,
  fetchBrowserBinary,
  deleteBrowserBinary,
  performBrowserAction,
  updateSetting
} from "../../services/chatApi";

export default function BrowserSettingsSection() {
  const [engineChoice, setEngineChoice] = useState(() => {
    return localStorage.getItem("rie_browser_engine") || "default";
  });
  const [headlessMode, setHeadlessMode] = useState(() => {
    return localStorage.getItem("rie_camofox_headless_mode") || "auto";
  });
  const [status, setStatus] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [expandedSessionId, setExpandedSessionId] = useState(null);
  const [closingThreadId, setClosingThreadId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [fetchingBinary, setFetchingBinary] = useState(false);
  const [deletingBinary, setDeletingBinary] = useState(false);
  const [error, setError] = useState(null);

  const fetchBrowserData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [statusData, sessionsData] = await Promise.all([
        getBrowserStatus(),
        getBrowserSessions().catch(() => ({ sessions: [] })),
      ]);
      setStatus(statusData);
      setSessions(Array.isArray(sessionsData?.sessions) ? sessionsData.sessions : []);
      if (statusData?.headless_mode) {
        setHeadlessMode(statusData.headless_mode);
        localStorage.setItem("rie_camofox_headless_mode", statusData.headless_mode);
      }
      if (statusData?.is_fetching) {
        setFetchingBinary(true);
      } else {
        setFetchingBinary(false);
      }
    } catch (err) {
      console.error("Error fetching browser subsystem data:", err);
      setError(err.message || "Failed to connect to browser engine service.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBrowserData();
  }, [fetchBrowserData]);

  const handleSelectEngine = (choice) => {
    setEngineChoice(choice);
    localStorage.setItem("rie_browser_engine", choice);
    window.dispatchEvent(new Event("rie_browser_engine_change"));
  };

  const handleSelectHeadlessMode = async (mode) => {
    setHeadlessMode(mode);
    localStorage.setItem("rie_camofox_headless_mode", mode);
    try {
      await updateSetting("CAMOFOX_HEADLESS_MODE", mode);
    } catch (e) {
      console.error("Failed to save headless mode setting:", e);
    }
  };

  // Poll while binary is fetching
  useEffect(() => {
    let timer;
    let mounted = true;
    if (fetchingBinary) {
      timer = setInterval(async () => {
        try {
          const statusData = await getBrowserStatus();
          if (!mounted) return;
          setStatus(statusData);
          if (!statusData?.is_fetching) {
            setFetchingBinary(false);
          }
        } catch (e) {
          console.error("Polling status error:", e);
        }
      }, 1000);
    }
    return () => {
      mounted = false;
      if (timer) clearInterval(timer);
    };
  }, [fetchingBinary]);

  const handleDownloadBinary = async () => {
    try {
      setFetchingBinary(true);
      setError(null);
      await fetchBrowserBinary();
      await fetchBrowserData();
    } catch (err) {
      setFetchingBinary(false);
      setError(err.message || "Failed to download browser binary.");
    }
  };

  const handleDeleteBinary = async () => {
    if (!window.confirm("Are you sure you want to delete the downloaded Camoufox stealth browser binary (~150MB)? You can re-download it anytime.")) {
      return;
    }
    try {
      setDeletingBinary(true);
      setError(null);
      await deleteBrowserBinary();
      await fetchBrowserData();
    } catch (err) {
      setError(err.message || "Failed to delete browser binary.");
    } finally {
      setDeletingBinary(false);
    }
  };

  const isBinaryAvailable = status?.browser_binary?.available;
  const isBinaryBundled = status?.browser_binary?.bundled;
  const isFetching = fetchingBinary || status?.is_fetching;
  const downloadPct = status?.download_percentage ?? 0;
  const downloadStage = status?.download_stage || (isFetching ? "downloading" : "idle");
  const downloadBytes = status?.download_bytes || 0;
  const totalBytes = status?.total_bytes || 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-medium text-neutral-100 flex items-center gap-2">
            <Globe className="w-4 h-4 text-neutral-400" /> Browser Engine &amp; Sessions
            <InfoTooltip text="Choose your preferred browser engine and inspect active per-chat browser sessions." />
          </h3>
        </div>
        {engineChoice === "camoufox" && (
          <button
            onClick={fetchBrowserData}
            disabled={loading || actionLoading}
            className="p-1.5 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 rounded-lg transition-colors border border-neutral-800"
            title="Refresh Status"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs rounded-lg">
          {error}
        </div>
      )}

      {/* Selector Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Default Browser Option */}
        <div
          onClick={() => handleSelectEngine("default")}
          className={`p-4 rounded-xl border cursor-pointer transition-all ${
            engineChoice === "default"
              ? "bg-neutral-800/80 border-neutral-600 text-neutral-100"
              : "bg-neutral-900/40 border-neutral-800/80 text-neutral-400 hover:border-neutral-700"
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`p-2 rounded-lg ${
                engineChoice === "default"
                  ? "bg-neutral-700 text-neutral-100"
                  : "bg-neutral-800/60 text-neutral-400"
              }`}
            >
              <Monitor className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-medium text-xs text-neutral-200 flex items-center gap-2 flex-wrap">
                <span>Default Browser (Windows UI Tool)</span>
                <InfoTooltip text="Uses native Windows UI automation and system default browser. No downloads required." />
                {engineChoice === "default" && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-neutral-700 text-neutral-200 border border-neutral-600">
                    Active
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Camoufox Option */}
        <div
          onClick={() => handleSelectEngine("camoufox")}
          className={`p-4 rounded-xl border cursor-pointer transition-all ${
            engineChoice === "camoufox"
              ? "bg-neutral-800/80 border-neutral-600 text-neutral-100"
              : "bg-neutral-900/40 border-neutral-800/80 text-neutral-400 hover:border-neutral-700"
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`p-2 rounded-lg ${
                engineChoice === "camoufox"
                  ? "bg-neutral-700 text-neutral-100"
                  : "bg-neutral-800/60 text-neutral-400"
              }`}
            >
              <Cpu className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-medium text-xs text-neutral-200 flex items-center gap-2 flex-wrap">
                <span>Camoufox Engine (Stealth Firefox)</span>
                <InfoTooltip text="Embedded stealth browser engine with C++ anti-fingerprinting. Pre-bundled & ready to use." />
                {engineChoice === "camoufox" && (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-neutral-700 text-neutral-200 border border-neutral-600">
                    Active
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Default Browser View */}
      {engineChoice === "default" && (
        <div className="p-4 bg-neutral-900/40 border border-neutral-800/80 rounded-xl space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-neutral-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" /> Windows Native UI Automation Active
          </div>
          <p className="text-xs text-neutral-400 leading-relaxed">
            Rie will use your system's default browser with native Windows UI tools. Camoufox browser binaries and stealth profile management are hidden.
          </p>
        </div>
      )}

      {/* Camoufox View */}
      {engineChoice === "camoufox" && (
        <div className="space-y-4">
          {/* Fallback Banner if binary is missing */}
          {!isBinaryAvailable && (
            <div className="p-3.5 bg-amber-500/10 border border-amber-500/20 rounded-xl flex items-center gap-2 text-xs text-amber-400 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Camoufox browser binary not detected in app bundle. Rebuild or restart the backend sidecar.</span>
            </div>
          )}

          {/* Browser Window Mode Selector (headless, normal, auto) */}
          <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-xl p-4 space-y-3">
            <div>
              <h4 className="font-medium text-xs text-neutral-200 flex items-center gap-2">
                <Monitor className="w-3.5 h-3.5 text-neutral-400" /> Browser Window Mode
                <InfoTooltip text="Configure whether Camoufox runs in headless mode, visible desktop GUI mode, or smart auto mode." />
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              {/* Headless Option */}
              <div
                onClick={() => handleSelectHeadlessMode("headless")}
                className={`p-3 rounded-lg border cursor-pointer transition-all ${
                  headlessMode === "headless"
                    ? "bg-neutral-800/90 border-neutral-600 text-neutral-100 ring-1 ring-neutral-500/50"
                    : "bg-neutral-950/60 border-neutral-800/80 text-neutral-400 hover:border-neutral-700"
                }`}
              >
                <div className="flex items-center gap-2">
                  <EyeOff className={`w-3.5 h-3.5 ${headlessMode === "headless" ? "text-neutral-200" : "text-neutral-500"}`} />
                  <span className="font-medium text-xs text-neutral-200">Headless</span>
                  <InfoTooltip text="Invisibly runs in background. Fastest performance without opening desktop windows." />
                  {headlessMode === "headless" && (
                    <span className="ml-auto text-[9px] px-1.5 py-0.5 rounded bg-white/[0.08] text-neutral-200 border border-white/10 font-mono">
                      Active
                    </span>
                  )}
                </div>
              </div>

              {/* Normal / GUI Option */}
              <div
                onClick={() => handleSelectHeadlessMode("normal")}
                className={`p-3 rounded-lg border cursor-pointer transition-all ${
                  headlessMode === "normal"
                    ? "bg-neutral-800/90 border-neutral-600 text-neutral-100 ring-1 ring-neutral-500/50"
                    : "bg-neutral-950/60 border-neutral-800/80 text-neutral-400 hover:border-neutral-700"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Eye className={`w-3.5 h-3.5 ${headlessMode === "normal" ? "text-neutral-200" : "text-neutral-500"}`} />
                  <span className="font-medium text-xs text-neutral-200">Normal</span>
                  <InfoTooltip text="Opens a visible GUI window on desktop with full video/audio playback and manual input." />
                  {headlessMode === "normal" && (
                    <span className="ml-auto text-[9px] px-1.5 py-0.5 rounded bg-white/[0.08] text-neutral-200 border border-white/10 font-mono">
                      Active
                    </span>
                  )}
                </div>
              </div>

              {/* Auto Option */}
              <div
                onClick={() => handleSelectHeadlessMode("auto")}
                className={`p-3 rounded-lg border cursor-pointer transition-all ${
                  headlessMode === "auto"
                    ? "bg-neutral-800/90 border-neutral-600 text-neutral-100 ring-1 ring-neutral-500/50"
                    : "bg-neutral-950/60 border-neutral-800/80 text-neutral-400 hover:border-neutral-700"
                }`}
              >
                <div className="flex items-center gap-2">
                  <Sparkles className={`w-3.5 h-3.5 ${headlessMode === "auto" ? "text-neutral-200" : "text-neutral-500"}`} />
                  <span className="font-medium text-xs text-neutral-200">Auto</span>
                  <InfoTooltip text="AI automatically chooses headless for background tasks and visible GUI for user media & interactive sessions." />
                  {headlessMode === "auto" && (
                    <span className="ml-auto text-[9px] px-1.5 py-0.5 rounded bg-white/[0.08] text-neutral-200 border border-white/10 font-mono">
                      Active
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Active Chat Browser Sessions Card */}
          <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-medium text-xs text-neutral-200">Active Chat Browser Sessions</h4>
                <p className="text-[11px] text-neutral-400 mt-0.5">
                  Each chat automatically gets its own isolated browser tab while sharing login cookies.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchBrowserData}
                disabled={loading}
                className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 text-xs font-medium rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
            </div>

            <div className="divide-y divide-neutral-800/70">
              {sessions.length === 0 ? (
                <div className="py-5 text-center text-xs text-neutral-500">
                  No active chat browser sessions right now. Open a URL in any chat or ask the agent to browse.
                </div>
              ) : (
                sessions.map((sess) => {
                  const isExpanded = expandedSessionId === sess.thread_id;
                  const historyItems = Array.isArray(sess.history) ? sess.history : [];
                  return (
                    <div key={sess.thread_id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-xs text-neutral-200 truncate">
                              {sess.title || sess.url || "Untitled Page"}
                            </span>
                            <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-neutral-800 text-neutral-400 border border-neutral-700">
                              chat: {sess.thread_id === "__default__" ? "default" : sess.thread_id.slice(0, 8)}
                            </span>
                            <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                              {sess.headless ? "In-App" : "Native"}
                            </span>
                          </div>
                          <div className="text-[11px] text-neutral-500 truncate mt-0.5">
                            {sess.url || "about:blank"}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setExpandedSessionId(isExpanded ? null : sess.thread_id)}
                            className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 flex items-center gap-1 transition-colors"
                            title="Toggle navigation history"
                          >
                            <History className="w-3 h-3" />
                            <span>{sess.history_count || 0}</span>
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>

                          <button
                            type="button"
                            disabled={closingThreadId === sess.thread_id}
                            onClick={async () => {
                              setClosingThreadId(sess.thread_id);
                              try {
                                await performBrowserAction("close", {}, sess.thread_id);
                                await fetchBrowserData();
                              } catch (err) {
                                setError(err.message || "Failed to close browser session.");
                              } finally {
                                setClosingThreadId(null);
                              }
                            }}
                            className="p-1.5 text-neutral-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors border border-transparent hover:border-rose-500/20 disabled:opacity-50"
                            title="Close this chat's browser session"
                          >
                            {closingThreadId === sess.thread_id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />
                            ) : (
                              <X className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="pl-3 pr-2 py-2 bg-neutral-950/70 border border-neutral-800/70 rounded-lg space-y-1 max-h-40 overflow-y-auto">
                          {historyItems.length === 0 ? (
                            <p className="text-[11px] text-neutral-500">No navigation history recorded yet.</p>
                          ) : (
                            historyItems.map((h, idx) => (
                              <div key={`${h.url}-${idx}`} className="flex items-center justify-between gap-2 text-[11px] py-0.5">
                                <span className="text-neutral-300 truncate" title={h.url}>
                                  {h.title && h.title !== h.url ? `${h.title} — ` : ""}
                                  <span className="text-neutral-500">{h.url}</span>
                                </span>
                                <span className="text-[10px] text-neutral-600 shrink-0">
                                  {h.timestamp ? new Date(h.timestamp).toLocaleTimeString() : ""}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
