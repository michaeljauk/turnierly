// Live snapshots: a WebSocket to the tournament room with reconnect, and a polling fallback
// every 60 seconds with an ETag while the socket is down. One socket and one timer per page, so
// a TV can run for hours without growing memory.

import { heartbeat } from "./net.js";

const POLL_MS = 60_000;
const PING_MS = 30_000;
/**
 * The room answers `ping` with `pong`. Without any message this long after a ping, the socket
 * counts as lost: on a network without uplink an open socket sees no close for minutes.
 */
const PONG_MS = 10_000;
const MAX_RETRY_MS = 30_000;

/**
 * Close codes of the room that end the connection for good (src/tournament-room.ts, CLOSE).
 * The page shows the state and does not reconnect.
 */
const FINAL_CLOSE = { 4403: "linkRevoked", 4404: "notPublic" };

/**
 * States for `onStatus`: "connecting", "online", "offline", and the final "linkRevoked" and
 * "notPublic". `goneState`: the final state when polling answers 404 (the helper link or the
 * public tournament is gone); without it, a 404 counts as offline. A socket that gives no answer
 * to its keep-alive `ping` in time (`heartbeat`) counts as lost: the page reports "connecting",
 * polls, and opens a new socket. A socket that closes without a final code reports "connecting",
 * or "offline" when the last poll got no answer or the browser says it is offline: a network may
 * block the WebSocket upgrade and still pass HTTP. `pingMs` and `pongMs` are for tests.
 * @param {{ wsPath: string, pollPath: string, version: number, goneState?: string,
 *   onSnapshot: (snapshot: object) => void, onStatus?: (state: string, version: number) => void,
 *   pingMs?: number, pongMs?: number }} options
 */
export function connectLive(options) {
  let version = options.version ?? -1;
  let socket = null;
  let retry = 0;
  let retryTimer = 0;
  let pollTimer = 0;
  /** Keep-alive of the open socket (`heartbeat`), or null. */
  let beat = null;
  /** Set once the room ended the connection for good. */
  let ended = null;
  /**
   * False after a poll that got no answer, true after a poll that got one. Until the first poll
   * nothing says that the network is down.
   */
  let pollAnswered = true;

  const status = (state) => options.onStatus?.(ended ?? state, version);

  /** Stops every timer and the socket, and reports the final state. */
  function end(state) {
    if (ended) return;
    ended = state;
    clearTimeout(retryTimer);
    stopBeat();
    stopPolling();
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
    const ws = socket;
    socket = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000, "done");
    options.onStatus?.(state, version);
  }

  const accept = (snapshot) => {
    if (!snapshot || typeof snapshot.version !== "number") return;
    if (snapshot.version < version) return;
    version = snapshot.version;
    options.onSnapshot(snapshot);
  };

  /**
   * The state after a poll that got an answer. The answer shows that the network works, so the
   * state is never "offline": "online" with an open socket, "connecting" otherwise (a socket in
   * CONNECTING, the wait before a reconnect, or a network that blocks WebSocket but passes HTTP).
   * "offline" comes only from a poll without an answer.
   */
  const pollState = () => (socket?.readyState === WebSocket.OPEN ? "online" : "connecting");

  async function poll() {
    try {
      const res = await fetch(options.pollPath, {
        headers: version >= 0 ? { "If-None-Match": `"v${version}"` } : {},
        credentials: "same-origin",
        cache: "no-store",
      });
      pollAnswered = true;
      if (ended) return;
      if (res.status === 404 && options.goneState) {
        end(options.goneState);
        return;
      }
      if (res.status === 200) accept(await res.json());
      // "online" only with an open socket: a new socket after a lost one may hang in CONNECTING.
      if (res.status === 200 || res.status === 304) status(pollState());
    } catch {
      pollAnswered = false;
      status("offline");
    }
  }

  const startPolling = () => {
    if (!pollTimer && !ended) pollTimer = setInterval(poll, POLL_MS);
  };
  const stopPolling = () => {
    clearInterval(pollTimer);
    pollTimer = 0;
  };
  const stopBeat = () => {
    beat?.stop();
    beat = null;
  };

  function schedule() {
    clearTimeout(retryTimer);
    if (ended) return;
    const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** retry) + Math.random() * 1000;
    retry = Math.min(retry + 1, 6);
    retryTimer = setTimeout(open, delay);
  }

  function open() {
    clearTimeout(retryTimer);
    if (socket || ended) return;
    status("connecting");
    const url = new URL(options.wsPath, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    // The version the page shows: the room sends the first snapshot only if it is newer.
    if (version >= 0) url.searchParams.set("since", String(version));
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      startPolling();
      schedule();
      return;
    }
    socket = ws;
    /** Set when the keep-alive gave up on this socket: its late close event changes nothing. */
    let lost = false;
    ws.addEventListener("open", () => {
      retry = 0;
      stopPolling();
      status("online");
      stopBeat();
      beat = heartbeat({
        send: () => {
          if (ws.readyState === WebSocket.OPEN) ws.send("ping");
        },
        onTimeout: () => {
          if (socket !== ws || ended) return;
          lost = true;
          beat = null;
          socket = null;
          try {
            ws.close(1000, "no pong");
          } catch {
            // The socket is gone already.
          }
          status("connecting");
          startPolling();
          schedule();
        },
        pingMs: options.pingMs ?? PING_MS,
        pongMs: options.pongMs ?? PONG_MS,
      });
    });
    ws.addEventListener("message", (event) => {
      // Any message shows that the connection works.
      if (socket === ws) beat?.alive();
      if (event.data === "pong") return;
      try {
        const message = JSON.parse(event.data);
        if (message.type === "snapshot") accept(message.snapshot);
      } catch {
        // Not a snapshot. Ignore it.
      }
    });
    ws.addEventListener("close", (event) => {
      if (lost) return;
      if (socket === ws) {
        socket = null;
        stopBeat();
      }
      const final = FINAL_CLOSE[event.code];
      if (final) {
        end(final);
        return;
      }
      if (ended) return;
      // A network that passes HTTP but blocks the WebSocket upgrade closes every socket (error,
      // then 1006) while commands and polls get answers. So a close alone does not say offline:
      // only a poll without an answer, or a browser that says it is offline, does.
      status(pollAnswered && globalThis.navigator?.onLine !== false ? "connecting" : "offline");
      // A link or tournament that is gone fails the upgrade without a close code: ask once.
      if (retry === 0) void poll();
      startPolling();
      schedule();
    });
    ws.addEventListener("error", () => ws.close());
  }

  function wake() {
    if (ended) return;
    if (document.visibilityState === "visible" && !socket) {
      retry = 0;
      open();
      void poll();
    }
  }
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
    /** Ends the connection: no socket, no polls, no reconnects. For tests. */
    close: () => end("closed"),
  };
}
