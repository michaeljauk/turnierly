// Live snapshots: a WebSocket to the tournament room with reconnect, and a polling fallback
// every 60 seconds with an ETag while the socket is down. One socket and one timer per page, so
// a TV can run for hours without growing memory.

const POLL_MS = 60_000;
const PING_MS = 30_000;
const MAX_RETRY_MS = 30_000;

/**
 * @param {{ wsPath: string, pollPath: string, version: number,
 *   onSnapshot: (snapshot: object) => void, onStatus?: (state: string, version: number) => void }} options
 */
export function connectLive(options) {
  let version = options.version ?? -1;
  let socket = null;
  let retry = 0;
  let retryTimer = 0;
  let pollTimer = 0;
  let pingTimer = 0;

  const status = (state) => options.onStatus?.(state, version);

  const accept = (snapshot) => {
    if (!snapshot || typeof snapshot.version !== "number") return;
    if (snapshot.version < version) return;
    version = snapshot.version;
    options.onSnapshot(snapshot);
  };

  async function poll() {
    try {
      const res = await fetch(options.pollPath, {
        headers: version >= 0 ? { "If-None-Match": `"v${version}"` } : {},
        credentials: "same-origin",
        cache: "no-store",
      });
      if (res.status === 200) accept(await res.json());
      if (res.status === 200 || res.status === 304) status(socket ? "online" : "offline");
    } catch {
      status("offline");
    }
  }

  const startPolling = () => {
    if (!pollTimer) pollTimer = setInterval(poll, POLL_MS);
  };
  const stopPolling = () => {
    clearInterval(pollTimer);
    pollTimer = 0;
  };

  function schedule() {
    clearTimeout(retryTimer);
    const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** retry) + Math.random() * 1000;
    retry = Math.min(retry + 1, 6);
    retryTimer = setTimeout(open, delay);
  }

  function open() {
    clearTimeout(retryTimer);
    if (socket) return;
    status("connecting");
    const url = new URL(options.wsPath, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      startPolling();
      schedule();
      return;
    }
    socket = ws;
    ws.addEventListener("open", () => {
      retry = 0;
      stopPolling();
      status("online");
      clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, PING_MS);
    });
    ws.addEventListener("message", (event) => {
      if (event.data === "pong") return;
      try {
        const message = JSON.parse(event.data);
        if (message.type === "snapshot") accept(message.snapshot);
      } catch {
        // Not a snapshot. Ignore it.
      }
    });
    ws.addEventListener("close", () => {
      clearInterval(pingTimer);
      if (socket === ws) socket = null;
      status("offline");
      startPolling();
      schedule();
    });
    ws.addEventListener("error", () => ws.close());
  }

  const wake = () => {
    if (document.visibilityState === "visible" && !socket) {
      retry = 0;
      open();
      void poll();
    }
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);

  open();
  return {
    /** Loads the snapshot now, e.g. after a command. */
    refresh: poll,
    /** Takes a snapshot from another source, e.g. a command answer. */
    accept,
    get version() {
      return version;
    },
    get connected() {
      return socket?.readyState === WebSocket.OPEN;
    },
  };
}
