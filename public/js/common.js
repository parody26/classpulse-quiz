export function getApiBaseUrl() {
  const params = new URLSearchParams(location.search);
  const queryApi = params.get("api");
  if (queryApi && /^https?:\/\//i.test(queryApi)) {
    return queryApi.replace(/\/+$/, "");
  }
  const configured = window.QUIZ_CONFIG?.apiBaseUrl || "";
  return configured ? configured.replace(/\/+$/, "") : "";
}

export function getStudentPortalUrl() {
  const configured = window.QUIZ_CONFIG?.studentPortalUrl || "";
  return configured ? configured.replace(/\/+$/, "") + "/" : `${location.origin}/`;
}

export function apiUrl(path) {
  const base = getApiBaseUrl();
  return base ? `${base}${path}` : path;
}

export function apiFetch(path, options = {}) {
  return fetch(apiUrl(path), options);
}

export function getWebSocketUrl() {
  const base = getApiBaseUrl();
  if (base) {
    return base.replace(/^http/i, "ws");
  }
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}`;
}

export function formatCountdown(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const totalSeconds = Math.ceil(safeMs / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatDurationPrecise(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const totalTenths = Math.round(safeMs / 100);
  const mins = Math.floor(totalTenths / 600);
  const secs = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function statusLabel(status) {
  if (status === "running") return "Quiz Live";
  if (status === "ended") return "Time Over";
  return "Waiting for Teacher";
}

export function createLiveSocket({ role, getToken, onState, onFallbackPoll, onConnectionChange }) {
  let ws = null;
  let reconnectTimer = null;
  let pollTimer = null;
  let wsConnected = false;
  let closedManually = false;

  function startFallbackPolling() {
    if (pollTimer || !onFallbackPoll) return;
    pollTimer = setInterval(() => {
      if (!wsConnected && !closedManually) {
        onFallbackPoll();
      }
    }, 1500);
  }

  function stopFallbackPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function connect() {
    if (closedManually) return;
    ws = new WebSocket(getWebSocketUrl());

    ws.addEventListener("open", () => {
      wsConnected = true;
      stopFallbackPolling();
      onConnectionChange?.(true);
      const token = getToken();
      if (token) {
        ws.send(JSON.stringify({ type: "auth", role, token }));
      }
    });

    ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "state" && msg.payload) {
          onState(msg.payload);
        }
      } catch {
        // Ignore malformed messages
      }
    });

    ws.addEventListener("close", () => {
      wsConnected = false;
      onConnectionChange?.(false);
      startFallbackPolling();
      if (!closedManually) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, 2000);
      }
    });

    ws.addEventListener("error", () => {
      ws.close();
    });
  }

  function authenticate() {
    const token = getToken();
    if (ws && ws.readyState === WebSocket.OPEN && token) {
      ws.send(JSON.stringify({ type: "auth", role, token }));
    }
  }

  function destroy() {
    closedManually = true;
    clearTimeout(reconnectTimer);
    stopFallbackPolling();
    if (ws) ws.close();
  }

  connect();
  return { authenticate, destroy };
}
