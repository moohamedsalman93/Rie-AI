/**
 * API service for communicating with server chat backend
 */

import { getClientLocationPayload, getCachedClientLocationPayload } from "../utils/locationUtils";

export const API_BASE_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:14300";

/**
 * User device local clock for the backend (avoids wrong year/day in scheduling).
 * @returns {{ client_timezone?: string, client_local_datetime_iso: string }}
 */
export function getClientDatetimePayload() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const tzMin = -d.getTimezoneOffset();
  const sign = tzMin >= 0 ? "+" : "-";
  const abs = Math.abs(tzMin);
  const offH = pad(Math.floor(abs / 60));
  const offM = pad(abs % 60);
  const localIso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${offH}:${offM}`;
  let tz;
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    tz = undefined;
  }
  return {
    client_local_datetime_iso: localIso,
    ...(tz ? { client_timezone: tz } : {}),
  };
}

/**
 * Device clock + optional GPS for the backend (scheduling, nearby, weather).
 * @returns {Promise<Record<string, unknown>>}
 */
export async function getClientContextPayload() {
  const [datetime, location] = await Promise.all([
    Promise.resolve(getClientDatetimePayload()),
    getClientLocationPayload(),
  ]);
  return { ...datetime, ...location };
}

/**
 * Synchronous snapshot of device clock + cached GPS (if available).
 * @returns {Record<string, unknown>}
 */
export function getCachedClientContextPayload() {
  return {
    ...getClientDatetimePayload(),
    ...getCachedClientLocationPayload(),
  };
}

let appToken = null;

/**
 * Set the app token for future API calls
 * @param {string} token
 */
export function setAppToken(token) {
  appToken = token;
}

/**
 * Get the current app token
 * @returns {string|null}
 */
export function getAppToken() {
  return appToken;
}


/**
 * Get headers for API calls including the security token
 * @returns {Object}
 */
function getHeaders() {
  const headers = {
    "Content-Type": "application/json",
  };
  if (appToken) {
    headers["X-Rie-App-Token"] = appToken;
  }
  return headers;
}

function pickServerErrorMessage(payload) {
  if (!payload) return "";
  if (typeof payload === "string") return payload.trim();
  if (typeof payload !== "object") return "";

  const candidateKeys = ["detail", "message", "error"];
  for (const key of candidateKeys) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
}

async function getResponseErrorMessage(response, fallbackMessage = "Request failed") {
  let serverMessage = "";

  try {
    const jsonPayload = await response.clone().json();
    serverMessage = pickServerErrorMessage(jsonPayload);
  } catch {
    // Non-JSON responses are handled below.
  }

  if (!serverMessage) {
    try {
      const textPayload = (await response.text()).trim();
      if (textPayload) {
        serverMessage = textPayload;
      }
    } catch {
      // Ignore body read failures and use fallback.
    }
  }

  if (serverMessage) {
    return serverMessage;
  }

  const statusPart = response.status ? ` (status ${response.status})` : "";
  return `${fallbackMessage}${statusPart}`;
}

async function throwHttpError(response, fallbackMessage) {
  const message = await getResponseErrorMessage(response, fallbackMessage);
  throw new Error(message);
}

/**
 * Resume a paused chat stream with decisions
 * @param {string} threadId
 * @param {Array} decisions
 * @param {Function} onChunk
 * @param {Function} onDone
 * @param {Function} onError
 * @param {AbortSignal} [signal]
 */
export async function resumeChat(
  threadId,
  decisions,
  onChunk,
  onDone,
  onError,
  signal = null,
  isVoice = false,
  projectRoot = null,
  token = null,
  chatMode = "agent",
  speedMode = "thinking"
) {
  const payload = {
    thread_id: threadId,
    decisions: decisions,
    project_root: projectRoot,
    is_voice: isVoice,
    token: token,
    chat_mode: chatMode,
    coding_mode: chatMode === "coding",
    speed_mode: speedMode,
    ...(await getClientContextPayload()),
  };

  try {
    const response = await fetch(`${API_BASE_URL}/chat/resume`, {
      method: "POST",
      headers: getHeaders(),
      signal,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      await throwHttpError(response, "Failed to resume chat");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n\n");
      buffer = lines.pop();

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          try {
            const data = JSON.parse(line.substring(6));
            onChunk(data);
          } catch (e) {
            console.error("Error parsing SSE data", e);
          }
        }
      }
    }
    onDone();
  } catch (error) {
    if (error.name === "AbortError") return;
    if (onError) onError(error);
    else console.error("Resume error:", error);
  }
}

/**
 * Get pending HITL action for a thread
 * @param {string} threadId
 * @returns {Promise<Object|null>}
 */
export async function getPendingAction(threadId) {
  if (!threadId) return null;
  const response = await fetch(`${API_BASE_URL}/chat/pending/${threadId}`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
      await throwHttpError(response, "Failed to fetch pending action");
  }
  return response.json();
}

/**
 * Open a streaming chat connection using POST for large payloads (like images)
 * @param {string} message
 * @param {string} threadId
 * @param {string} imageUrl
 * @param {Function} onChunk
 * @param {Function} onDone
 * @param {Function} onError
 * @param {AbortSignal} [signal]
 * @param {boolean} [isVoice=false]
 * @param {string} [projectRoot=null]
 * @param {string} [saasToken=null]
 * @param {string} [clipboardText=null]
 * @param {string} [chatMode="agent"]
 * @param {string} [speedMode="thinking"]
 */
export async function streamChat(
  message,
  threadId = null,
  imageUrl = null,
  onChunk,
  onDone,
  onError,
  signal = null,
  isVoice = false,
  projectRoot = null,
  token = null,
  clipboardText = null,
  chatMode = "agent",
  speedMode = "thinking",
  friendTarget = null,
  knowledgeIds = null,
  skillIds = null,
  attachedFiles = null
) {
  const payload = {
    message,
    thread_id: threadId,
    image_url: imageUrl,
    is_voice: isVoice,
    project_root: projectRoot,
    token: token,
    clipboard_text: clipboardText,
    chat_mode: chatMode,
    coding_mode: chatMode === "coding",
    speed_mode: speedMode,
    friend_target_id: friendTarget?.id || null,
    friend_target_name: friendTarget?.name || null,
    ...(knowledgeIds?.length ? { knowledge_ids: knowledgeIds } : {}),
    ...(skillIds?.length ? { skill_ids: skillIds } : {}),
    ...(attachedFiles?.length ? { attached_files: attachedFiles.map(f => ({ name: f.name, content: f.content })) } : {}),
    ...(await getClientContextPayload()),
  };
  try {
    const response = await fetch(`${API_BASE_URL}/chat/stream`, {
      method: "POST",
      headers: getHeaders(),
      signal,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      await throwHttpError(response, "Failed to start chat stream");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const normalized = buffer.replace(/\r\n/g, "\n");
      const lines = normalized.split("\n\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("data: ")) {
          try {
            const data = JSON.parse(trimmed.substring(6));
            onChunk(data);
          } catch (e) {
            console.error("Error parsing SSE data", e, trimmed);
          }
        }
      }
    }
    onDone();
  } catch (error) {
    if (onError) onError(error);
    else console.error("Stream error:", error);
  }
}

/**
 * Check if the API is available and configured
 * @returns {Promise<{message: string, agent_configured: boolean, tavily_configured: boolean, web_search_configured: boolean, web_search_provider: string}>}
 * Prefer `web_search_configured` for active-provider readiness; `tavily_configured` only reflects a Tavily API key.
 */
export async function checkApiHealth() {
  try {
    const response = await fetch(`${API_BASE_URL}/`, {
      method: "GET",
      headers: getHeaders(),
    });

    if (!response.ok) {
      await throwHttpError(response, "Health check failed");
    }

    return await response.json();
  } catch (error) {
    if (error instanceof TypeError && error.message.includes("fetch")) {
      throw new Error("Unable to connect to chat API.");
    }
    throw error;
  }
}

export async function stopAgent() {
  const response = await fetch(`${API_BASE_URL}/agent/stop`, {
    method: "POST",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to stop agent");
  }

  return response.json();
}

/**
 * Send a request to cancel a running chat stream
 * @param {string} threadId
 * @returns {Promise<Object>}
 */
export async function cancelChat(threadId) {
  if (!threadId) return;
  const response = await fetch(`${API_BASE_URL}/chat/cancel`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ thread_id: threadId }),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to cancel chat");
  }
  return response.json();
}

/**
 * Cancel a running live voice subagent job (fallback when WebSocket is closed)
 */
export async function cancelLiveJob(jobId) {
  if (!jobId) return { status: "ignored", cancelled: false };
  const response = await fetch(`${API_BASE_URL}/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to cancel subagent job");
  }
  return response.json();
}

/**
 * Fetch running and recent background subagent jobs and subchats for the Swarm panel
 * @param {number} limit
 * @returns {Promise<{jobs: Array, subchats: Array, running_count: number}>}
 */
export async function getSwarmAgents(limit = 30) {
  const response = await fetch(`${API_BASE_URL}/swarm/agents?limit=${encodeURIComponent(limit)}`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to load swarm agents");
  }
  return response.json();
}

/**
 * Stop a running subchat subagent
 * @param {string} subchatId
 * @returns {Promise<Object>}
 */
export async function cancelSubchat(subchatId) {
  if (!subchatId) return { status: "ignored", cancelled: false };
  const response = await fetch(`${API_BASE_URL}/subchats/${encodeURIComponent(subchatId)}/cancel`, {
    method: "POST",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to stop subagent");
  }
  return response.json();
}

/**
 * Get current settings (always masked)
 * @returns {Promise<Object>}
 */
export async function getSettings() {
  const response = await fetch(`${API_BASE_URL}/settings`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to load settings");
  }
  return response.json();
}

/**
 * Update a specific setting
 * @param {string} key
 * @param {string} value
 * @returns {Promise<Object>}
 */
export async function updateSetting(key, value) {
  const response = await fetch(`${API_BASE_URL}/settings`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ key, value }),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to update setting");
  }
  return response.json();
}

/**
 * Fetch summarized token usage metrics and daily history
 * @param {number} days
 * @returns {Promise<Object>}
 */
export async function getTokenUsageSummary(days = 30) {
  const response = await fetch(`${API_BASE_URL}/token-usage/summary?days=${days}`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to load token usage summary");
  }
  return response.json();
}

/**
 * Fetch daily token usage records
 * @param {number} days
 * @param {string|null} startDate
 * @param {string|null} endDate
 * @returns {Promise<Array>}
 */
export async function getDailyTokenUsage(days = 30, startDate = null, endDate = null) {
  const params = new URLSearchParams();
  if (days) params.set("days", String(days));
  if (startDate) params.set("start_date", startDate);
  if (endDate) params.set("end_date", endDate);

  const response = await fetch(`${API_BASE_URL}/token-usage/daily?${params.toString()}`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to load daily token usage");
  }
  return response.json();
}

/**
 * Fetch raw token usage logs
 * @param {number} limit
 * @param {number} offset
 * @returns {Promise<Array>}
 */
export async function getTokenUsageLogs(limit = 50, offset = 0) {
  const response = await fetch(`${API_BASE_URL}/token-usage/logs?limit=${limit}&offset=${offset}`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to load token usage logs");
  }
  return response.json();
}

/**
 * Clear all token usage history
 * @returns {Promise<Object>}
 */
export async function clearTokenUsage() {
  const response = await fetch(`${API_BASE_URL}/token-usage/clear`, {
    method: "POST",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to clear token usage");
  }
  return response.json();
}

export async function getConnectivityIdentity() {
  const response = await fetch(`${API_BASE_URL}/connectivity/identity`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to load connectivity identity");
  }
  return response.json();
}

export async function sendConnectionRequest(targetEmail) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/requests`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ target_email: targetEmail }),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to send connection request");
  }
  return response.json();
}

export async function getConnectionRequests() {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/requests`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch connection requests");
  }
  return response.json();
}

export async function acceptConnectionRequest(requestId) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/requests/${encodeURIComponent(requestId)}/accept`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to accept connection request");
  }
  return response.json();
}

export async function declineConnectionRequest(requestId) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/requests/${encodeURIComponent(requestId)}/decline`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to decline connection request");
  }
  return response.json();
}

export async function cancelConnectionRequest(requestId) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to cancel connection request");
  }
  return response.json();
}

export async function getConnections() {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch connections");
  }
  return response.json();
}

export const sendFriendRequest = sendConnectionRequest;
export const getFriendRequests = getConnectionRequests;
export const acceptFriendRequest = acceptConnectionRequest;
export const declineFriendRequest = declineConnectionRequest;
export const cancelFriendRequest = cancelConnectionRequest;
export const getFriends = getConnections;

export async function getPeerAccessCatalog() {
  const response = await fetch(`${API_BASE_URL}/connectivity/peer-access/catalog`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch peer access catalog");
  }
  return response.json();
}

export async function updateFriendAccess(friendId, body) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}/access`, {
    method: "PATCH",
    headers: getHeaders(),
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to update peer access");
  }
  return response.json();
}
export const updateConnectionAccess = updateFriendAccess;

export async function removeFriend(friendId) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to remove connection");
  }
  return response.json();
}
export const removeConnection = removeFriend;

export async function fetchPeerQueryHistory(limit = 100, offset = 0) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const response = await fetch(`${API_BASE_URL}/connectivity/peer-query-history?${params}`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch peer query history");
  }
  return response.json();
}

export async function clearPeerQueryHistory() {
  const response = await fetch(`${API_BASE_URL}/connectivity/peer-query-history`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to clear peer query history");
  }
  return response.json();
}

export async function askConnection(friendId, query, threadId = null) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}/ask`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ friend_id: friendId, query, thread_id: threadId }),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to ask connection");
  }
  return response.json();
}
export const askFriend = askConnection;

export async function streamConnectionChat(
  friendId,
  query,
  threadId,
  onChunk,
  onDone,
  onError,
  signal = null
) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}/ask/stream`, {
    method: "POST",
    headers: getHeaders(),
    signal,
    body: JSON.stringify({ friend_id: friendId, query, thread_id: threadId }),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to ask connection");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const normalized = buffer.replace(/\r\n/g, "\n");
      const lines = normalized.split("\n\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data: ")) continue;
        try {
          const data = JSON.parse(trimmed.substring(6));
          if (onChunk) onChunk(data);
        } catch (e) {
          console.error("Error parsing connection stream SSE data", e, trimmed);
        }
      }
    }
    if (onDone) onDone();
  } catch (error) {
    if (error.name === "AbortError") return;
    if (onError) onError(error);
    else console.error("Connection stream error:", error);
  }
}
export const streamFriendChat = streamConnectionChat;

export async function cancelConnectionStream(friendId, threadId, streamId = null) {
  if (!friendId || !threadId) return { status: "ignored", cancelled: false };
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}/ask/stream/cancel`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ thread_id: threadId, stream_id: streamId }),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to cancel connection stream");
  }
  return response.json();
}
export const cancelFriendStream = cancelConnectionStream;

export async function checkFriendStatus(friendId) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}/status`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to check connection status");
  }
  return response.json();
}
export const checkConnectionStatus = checkFriendStatus;

export async function getFriendApproval(friendId, threadId) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}/approval?thread_id=${encodeURIComponent(threadId)}`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to get connection approval");
  }
  return response.json();
}

export async function approveFriendForThread(friendId, threadId) {
  const response = await fetch(`${API_BASE_URL}/connectivity/connections/${encodeURIComponent(friendId)}/approval`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ thread_id: threadId }),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to approve connection");
  }
  return response.json();
}
export const getConnectionApproval = getFriendApproval;
export const approveConnectionForThread = approveFriendForThread;

/**
 * Get backend logs
 * @returns {Promise<{logs: string}>}
 */
export async function getLogs() {
  const response = await fetch(`${API_BASE_URL}/logs`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch logs");
  }
  return response.json();
}

/**
 * Download the bundled embedding model with progress.
 * @param {Function} onProgress - Callback({ progress, message, done, error }) for each progress update
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export async function downloadEmbeddingModel(onProgress) {
  const response = await fetch(`${API_BASE_URL}/embedding/download`, {
    method: "POST",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to start embedding download");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop();

    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          const data = JSON.parse(line.substring(6));
          if (onProgress) onProgress(data);
          if (data.done) {
            return { success: !data.error, error: data.error };
          }
        } catch (e) {
          console.error("Error parsing embedding download SSE:", e);
        }
      }
    }
  }
  return { success: true };
}

/**
 * Get MCP server status and available tools
 * @returns {Promise<{configured_servers: Array, server_count: number, loaded_tools_count: number, available_tools: Array, status: string}>}
 */
export async function getMcpStatus() {
  const response = await fetch(`${API_BASE_URL}/mcp/status`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch MCP status");
  }
  return response.json();
}

/**
 * Get dynamic categorized runtime tool catalog for Planner.
 * @returns {Promise<{tools: Array<{id: string, label: string, description: string, source: string, enabled: boolean}>}>}
 */
export async function getPlannerTools() {
  const response = await fetch(`${API_BASE_URL}/planner/tools`, {
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch planner tools");
  }
  return response.json();
}

/**
 * Generate instruction text for a Boss Team member using backend LLM.
 * @param {{boss_name:string, member_name:string, member_description?:string, selected_tools?:string[], style?:string, tone?:string}} payload
 * @returns {Promise<{instruction_text: string, reasoning_summary?: string}>}
 */
export async function generatePlannerInstruction(payload) {
  const response = await fetch(`${API_BASE_URL}/planner/generate-instruction`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to generate instruction");
  }
  return response.json();
}

/**
 * Get chat history threads
 * @param {number|null} limit
 * @param {number} offset
 * @param {string|null} search
 * @returns {Promise<Array>}
 */
export async function getHistory(limit = null, offset = 0, search = null) {
  const params = new URLSearchParams();
  if (limit !== null && limit !== undefined) params.append("limit", limit);
  if (offset) params.append("offset", offset);
  if (search && search.trim()) params.append("search", search.trim());
  const queryString = params.toString() ? `?${params.toString()}` : "";

  const response = await fetch(`${API_BASE_URL}/history${queryString}`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch history");
  }
  return response.json();
}

/**
 * Get messages for a specific thread
 * @param {string} threadId
 * @returns {Promise<Array>}
 */
export async function getThreadMessages(threadId) {
  const response = await fetch(`${API_BASE_URL}/history/${threadId}`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch messages");
  }
  return response.json();
}

/**
 * Get subchats for a parent thread
 * @param {string} threadId
 * @returns {Promise<Array>}
 */
export async function getSubchats(threadId) {
  if (!threadId) return [];
  try {
    const response = await fetch(`${API_BASE_URL}/history/${encodeURIComponent(threadId)}/subchats`, {
      method: "GET",
      headers: getHeaders(),
    });
    if (!response.ok) return [];
    return await response.json();
  } catch (e) {
    console.debug("Failed to fetch subchats:", e);
    return [];
  }
}

/**
 * Get thread metadata (title, parent_thread_id, subagent_type)
 * @param {string} threadId
 * @returns {Promise<Object|null>}
 */
export async function getThreadInfo(threadId) {
  if (!threadId) return null;
  try {
    const response = await fetch(`${API_BASE_URL}/history/${encodeURIComponent(threadId)}/info`, {
      method: "GET",
      headers: getHeaders(),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (e) {
    console.debug("Failed to fetch thread info:", e);
    return null;
  }
}

// The agent creates child threads as subchat_<tool_call_id>. A regular chat
// can have a local UUID before there's any history for the server to look up.
export async function getSubchatInfo(threadId) {
  if (!String(threadId ?? "").startsWith("subchat_")) return null;
  const info = await getThreadInfo(threadId);
  return info?.parent_thread_id ? info : null;
}

export async function getThreadContext(threadId) {
  if (!threadId) return null;
  try {
    const response = await fetch(`${API_BASE_URL}/chat/threads/${threadId}/context`, {
      method: "GET",
      headers: getHeaders(),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (e) {
    console.debug("Failed to fetch thread context breakdown:", e);
    return null;
  }
}


/**
 * Delete a thread
 * @param {string} threadId
 * @returns {Promise<Object>}
 */
export async function deleteThread(threadId) {
  const response = await fetch(`${API_BASE_URL}/history/${threadId}`, {
    method: "DELETE",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to delete thread");
  }
  return response.json();
}

/**
 * Clear all chat history
 * @returns {Promise<Object>}
 */
export async function clearAllHistory() {
  const response = await fetch(`${API_BASE_URL}/history`, {
    method: "DELETE",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to clear history");
  }
  return response.json();
}

/**
 * Fork a thread with history through a given user message.
 * @param {{ newThreadId: string, sourceThreadId?: string, untilMessageId?: string|number, messages: Array<{role: string, content: string, image_url?: string}> }} params
 */
export async function forkThread({
  newThreadId,
  sourceThreadId = null,
  untilMessageId = null,
  messages = [],
}) {
  const response = await fetch(`${API_BASE_URL}/history/fork`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      new_thread_id: newThreadId,
      source_thread_id: sourceThreadId || null,
      until_message_id: untilMessageId ?? null,
      messages,
    }),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fork thread");
  }
  return response.json();
}

/**
 * Capture a screenshot from the backend
 * @returns {Promise<{image: string}>} - base64 encoded image string
 */
export async function getScreenshot() {
  const response = await fetch(`${API_BASE_URL}/screenshot`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to capture screenshot");
  }
  return response.json();
}

/**
 * Capture desktop text context from the backend via UI Automation
 * @returns {Promise<{text: string}>}
 */
export async function getDesktopText() {
  const response = await fetch(`${API_BASE_URL}/desktop-text`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to capture desktop text");
  }
  return response.json();
}


/**
 * Fetch available Gemini 2.0 Multimodal Live voice personas
 * @returns {Promise<{voices: Array<{id: string, name: string, gender: string, description: string}>}>}
 */
export async function getLiveVoices() {
  const response = await fetch(`${API_BASE_URL}/audio/live-voices`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch live voices");
  }
  return response.json();
}

/**
 * Fetch list of downloaded models from local Ollama instance
 * @returns {Promise<{models: Array<string>}>}
 */
export async function getOllamaModels() {
  const response = await fetch(`${API_BASE_URL}/ollama/models`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch Ollama models");
  }
  return response.json();
}

/**
 * Fetch available Gemini models from Google Generative Language API
 * @returns {Promise<{models: Array<string>}>}
 */
export async function getGeminiModels() {
  const response = await fetch(`${API_BASE_URL}/gemini/models`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch Gemini models");
  }
  return response.json();
}

/**
 * Proxy request to Rie SaaS usage endpoint using stored token
 * @returns {Promise<Object>}
 */
export async function getRieUsage() {
  const response = await fetch(`${API_BASE_URL}/rie/usage`, {
    method: "GET",
    headers: getHeaders(),
  });

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error("Session expired");
    }
    await throwHttpError(response, "Failed to fetch usage");
  }
  return response.json();
}

// --- Scheduled tasks & notifications ---

/**
 * @param {Object} payload
 * @param {string} payload.text
 * @param {string} payload.run_at ISO datetime
 * @param {string} payload.thread_id
 * @param {string} [payload.chat_mode]
 * @param {string} [payload.speed_mode]
 * @param {"reminder"|"analysis_silent"|"analysis_inform"} [payload.intent]
 * @param {string} [payload.title]
 */
export async function scheduleTaskRequest(payload) {
  const response = await fetch(`${API_BASE_URL}/scheduler/schedule`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to schedule task");
  }
  return response.json();
}

export async function listScheduledTasks() {
  const response = await fetch(`${API_BASE_URL}/scheduler/tasks`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to list scheduled tasks");
  }
  return response.json();
}

export async function updateScheduledTask(jobId, payload) {
  const response = await fetch(`${API_BASE_URL}/scheduler/tasks/${encodeURIComponent(jobId)}`, {
    method: "PATCH",
    headers: getHeaders(),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to update scheduled task");
  }
  return response.json();
}

export async function cancelScheduledTask(jobId) {
  const response = await fetch(`${API_BASE_URL}/scheduler/tasks/${encodeURIComponent(jobId)}`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to cancel scheduled task");
  }
  return response.json();
}

export async function getScheduleNotifications() {
  const response = await fetch(`${API_BASE_URL}/scheduler/notifications`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to fetch schedule notifications");
  }
  return response.json();
}

export async function markScheduleNotificationRead(notifId) {
  const response = await fetch(
    `${API_BASE_URL}/scheduler/notifications/${encodeURIComponent(notifId)}/read`,
    {
      method: "POST",
      headers: getHeaders(),
    }
  );
  if (!response.ok) {
    await throwHttpError(response, "Failed to mark notification read");
  }
  return response.json();
}

export async function markAllScheduleNotificationsRead() {
  const response = await fetch(`${API_BASE_URL}/scheduler/notifications/read-all`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to mark notifications read");
  }
  return response.json();
}

/**
 * Export backup JSON for selected sections
 * @param {Object} options
 * @param {boolean} options.settings
 * @param {boolean} options.apis
 * @param {boolean} options.tools
 * @param {boolean} options.conversations
 * @param {boolean} options.knowledge
 * @returns {Promise<Object>} The backup JSON
 */
export async function exportBackup({ settings = false, apis = false, tools = false, conversations = false, knowledge = false }) {
  const params = new URLSearchParams({
    settings: String(settings),
    apis: String(apis),
    tools: String(tools),
    conversations: String(conversations),
    knowledge: String(knowledge),
  });
  const response = await fetch(`${API_BASE_URL}/settings/export-backup?${params}`, {
    method: "GET",
    headers: getHeaders(),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to export backup");
  }
  return response.json();
}

/**
 * Import backup JSON for selected sections
 * @param {Array<string>} importSections
 * @param {Object} data
 * @returns {Promise<Object>} The import result
 */
export async function importBackup(importSections, data) {
  const response = await fetch(`${API_BASE_URL}/settings/import-backup`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      import_sections: importSections,
      data: data,
    }),
  });
  if (!response.ok) {
    await throwHttpError(response, "Failed to import backup");
  }
  return response.json();
}

/** Browser Subsystem Settings & Observability APIs **/

export async function getBrowserStatus() {
  const response = await fetch(`${API_BASE_URL}/api/browser/status`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to get browser status");
  return response.json();
}

export async function getBrowserProfiles() {
  const response = await fetch(`${API_BASE_URL}/api/browser/profiles`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to list browser profiles");
  return response.json();
}

export async function createBrowserProfile(id, name) {
  const response = await fetch(`${API_BASE_URL}/api/browser/profiles`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ id, name }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to create browser profile");
  return response.json();
}

export async function deleteBrowserProfile(id) {
  const response = await fetch(`${API_BASE_URL}/api/browser/profiles/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to delete browser profile");
  return response.json();
}

export async function fetchBrowserBinary() {
  const response = await fetch(`${API_BASE_URL}/api/browser/runtime/fetch`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to start browser binary download");
  return response.json();
}

export async function deleteBrowserBinary() {
  const response = await fetch(`${API_BASE_URL}/api/browser/runtime/binary`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to delete browser binary");
  return response.json();
}

export async function getBrowserActiveSession(threadId = null) {
  const query = threadId ? `?thread_id=${encodeURIComponent(threadId)}` : "";
  const response = await fetch(`${API_BASE_URL}/api/browser/active_session${query}`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to get active browser session");
  return response.json();
}

export async function getBrowserSessions() {
  const response = await fetch(`${API_BASE_URL}/api/browser/sessions`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to list active browser sessions");
  return response.json();
}

export async function reassignBrowserSession(sourceThreadId, targetThreadId) {
  const response = await fetch(`${API_BASE_URL}/api/browser/sessions/reassign`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      source_thread_id: sourceThreadId,
      target_thread_id: targetThreadId,
    }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to reassign browser session");
  return response.json();
}

export async function performBrowserAction(action, payload = {}, threadId = null) {
  const body = threadId ? { action, thread_id: threadId, ...payload } : { action, ...payload };
  const response = await fetch(`${API_BASE_URL}/api/browser/action`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify(body),
  });
  if (!response.ok) await throwHttpError(response, `Failed to perform browser action: ${action}`);
  return response.json();
}

export async function getBrowserCookieSources() {
  const response = await fetch(`${API_BASE_URL}/api/browser/cookies/sources`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to get cookie sources");
  return response.json();
}

export async function importLocalBrowserCookies(sourceBrowser, domainFilter = null, profile = null) {
  const response = await fetch(`${API_BASE_URL}/api/browser/cookies/import_local`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      source_browser: sourceBrowser,
      domain_filter: domainFilter,
      profile: profile,
    }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to extract local cookies");
  return response.json();
}

export async function importJsonCookies(cookies, profile = null) {
  const response = await fetch(`${API_BASE_URL}/api/browser/cookies/import_json`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({
      cookies: cookies,
      profile: profile,
    }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to import JSON cookies");
  return response.json();
}

export async function getBrowserCookies() {
  const response = await fetch(`${API_BASE_URL}/api/browser/cookies`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to get loaded cookies");
  return response.json();
}

/**
 * Workstream and Activity Memory Sensor API endpoints
 */
export async function getWorkstreamConfig() {
  const response = await fetch(`${API_BASE_URL}/workstream/config`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to fetch Workstream configuration");
  return response.json();
}

export async function updateWorkstreamConfig(config) {
  const response = await fetch(`${API_BASE_URL}/workstream/config`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify(config),
  });
  if (!response.ok) await throwHttpError(response, "Failed to update Workstream configuration");
  return response.json();
}

export async function getWorkstreamSensorsStatus() {
  const response = await fetch(`${API_BASE_URL}/workstream/sensors/status`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to fetch Workstream sensor status");
  return response.json();
}

export async function getWorkstreamSummary(timeframe = "today") {
  const response = await fetch(`${API_BASE_URL}/workstream/summary?timeframe=${encodeURIComponent(timeframe)}`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to fetch Workstream summary");
  return response.json();
}

export async function triggerWorkstreamAggregation(timeframe = "today", force = false) {
  const response = await fetch(`${API_BASE_URL}/workstream/sessions/aggregate`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ timeframe, force }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to trigger session aggregation");
  return response.json();
}

export async function pruneWorkstreamEvents(retentionDays = 60) {
  const response = await fetch(`${API_BASE_URL}/workstream/prune`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ retention_days: retentionDays }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to prune workstream events");
  return response.json();
}

/** Plugin Manager APIs (On-Demand Installation) **/

export async function getWorkstreamPluginsStatus() {
  const response = await fetch(`${API_BASE_URL}/workstream/plugins/status`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to fetch plugins status");
  return response.json();
}

export async function installIdePlugin() {
  const response = await fetch(`${API_BASE_URL}/workstream/plugins/install-ide`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to install IDE companion");
  return response.json();
}

export async function uninstallIdePlugin() {
  const response = await fetch(`${API_BASE_URL}/workstream/plugins/uninstall-ide`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to uninstall IDE companion");
  return response.json();
}

export async function installTerminalPlugin() {
  const response = await fetch(`${API_BASE_URL}/workstream/plugins/install-terminal`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to inject terminal hooks");
  return response.json();
}

export async function uninstallTerminalPlugin() {
  const response = await fetch(`${API_BASE_URL}/workstream/plugins/uninstall-terminal`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to remove terminal hooks");
  return response.json();
}

export async function openBrowserPluginFolder() {
  const response = await fetch(`${API_BASE_URL}/workstream/plugins/open-browser-folder`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to open browser extension folder");
  return response.json();
}

// -------------------------------------------------------------
// Speaker Verification & Voice Profile API
// -------------------------------------------------------------

export async function getSpeakerStatus() {
  const response = await fetch(`${API_BASE_URL}/api/speaker/status`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to get speaker verification status");
  return response.json();
}

export async function getSpeakerProfile() {
  const response = await fetch(`${API_BASE_URL}/api/speaker/profile`, {
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to get speaker voice profile");
  return response.json();
}

export async function updateSpeakerThresholds({ user_threshold, unknown_threshold }) {
  const response = await fetch(`${API_BASE_URL}/api/speaker/thresholds`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ user_threshold, unknown_threshold }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to update speaker thresholds");
  return response.json();
}

export async function enrollSpeakerVoice({ samples, speaker_name = "USER", sample_rate = 16000 }) {
  const response = await fetch(`${API_BASE_URL}/api/speaker/enroll`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ samples, speaker_name, sample_rate }),
  });
  if (!response.ok) await throwHttpError(response, "Failed to enroll voice samples");
  return response.json();
}

export async function deleteSpeakerProfile() {
  const response = await fetch(`${API_BASE_URL}/api/speaker/profile`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!response.ok) await throwHttpError(response, "Failed to delete speaker voice profile");
  return response.json();
}

export async function verifySpeakerAudio({ audio, sample_rate = 16000, only_my_voice = false }) {
  if (only_my_voice && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(API_BASE_URL).hostname)) {
    throw new Error("Only My Voice requires the local Rie backend.");
  }
  const response = await fetch(`${API_BASE_URL}/api/speaker/verify`, {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify({ audio, sample_rate, ...(only_my_voice && { only_my_voice: true }) }),
    redirect: only_my_voice ? "error" : "follow",
  });
  if (!response.ok) await throwHttpError(response, "Failed to test speaker verification");
  const result = await response.json();
  if (only_my_voice && result.only_my_voice !== true) {
    throw new Error("Restart the updated local backend to test Only My Voice.");
  }
  return result;
}

export async function personalRequest(path = "", method = "GET", body) {
  const response = await fetch(API_BASE_URL + "/personal" + path, {
    method, headers: { ...getHeaders(), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) await throwHttpError(response, "Could not update personal assistant");
  return response.json();
}
