// Network helpers without DOM access, so tests can import them: a JSON request with an optional
// deadline, and the keep-alive check of a live socket.

/**
 * A helper command waits at most this long for its answer. On a network without uplink a request
 * can hang for minutes; after the deadline the queue counts the try as "no network" (status 0)
 * and sends the entry again later. The room runs a resend once (client id), so a command that
 * arrived despite the timeout is not stored twice.
 */
export const COMMAND_TIMEOUT_MS = 15_000;

/**
 * JSON request. Answers `{ status, body }`; a network failure answers status 0 with the code
 * "network", a request that got no full answer within `timeoutMs` status 0 with the code
 * "timeout". Without `timeoutMs` the request waits as long as the browser does.
 * @param {string} path
 * @param {unknown} [body] sent as JSON; without it the request is a GET
 * @param {string} [method]
 * @param {{ timeoutMs?: number, fetch?: typeof fetch }} [options] `fetch` for tests
 * @returns {Promise<{ status: number, body: any }>}
 */
export async function requestJson(path, body, method, options = {}) {
  const send = options.fetch ?? fetch;
  const signal = options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined;
  try {
    const res = await send(path, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
    let parsed = null;
    try {
      parsed = await res.json();
    } catch (error) {
      // The deadline also ends a body that does not arrive: that is no answer, not an empty one.
      if (signal?.aborted) throw error;
      parsed = null;
    }
    return { status: res.status, body: parsed };
  } catch {
    const code = signal?.aborted ? "timeout" : "network";
    return { status: 0, body: { ok: false, code, message: code } };
  }
}

/**
 * Keep-alive of a live socket: `send` goes out every `pingMs`, and an answer must come within
 * `pongMs` of a ping. On a network without uplink an open WebSocket stays open and sees no close,
 * so without an answer `onTimeout` runs once and the heartbeat stops. Call `alive` on every
 * message of the socket, `stop` when the socket closes.
 * @param {{ send: () => void, onTimeout: () => void, pingMs: number, pongMs: number }} options
 * @returns {{ alive: () => void, stop: () => void }}
 */
export function heartbeat({ send, onTimeout, pingMs, pongMs }) {
  let deadline = 0;
  const stop = () => {
    clearInterval(interval);
    clearTimeout(deadline);
    deadline = 0;
  };
  const interval = setInterval(() => {
    send();
    if (deadline) return;
    deadline = setTimeout(() => {
      stop();
      onTimeout();
    }, pongMs);
  }, pingMs);
  return {
    alive() {
      clearTimeout(deadline);
      deadline = 0;
    },
    stop,
  };
}
