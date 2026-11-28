// Network helpers without DOM access, so tests can import them: a JSON request with an optional
// deadline, and the keep-alive check of a live socket.

/**
 * A helper command waits at most this long for its answer. On a network without uplink a request
 * can hang for minutes; after the deadline the queue counts the try as "no network" (status 0)
 * and sends the entry again later. The room records the client id of a command that changed the
 * state, so a resend of a stored command is not stored twice. A command that the room refused or
 * that changed nothing records no client id: if its answer was lost, the resend runs again
 * against the state at that time.
 */
export const COMMAND_TIMEOUT_MS = 15_000;

/**
 * JSON request. Answers `{ status, body }`; a network failure answers status 0 with the code
 * "network", a request that got no full answer within `timeoutMs` status 0 with the code
 * "timeout". Without `timeoutMs` the request waits as long as the browser does. The deadline
 * uses `AbortController` and `setTimeout`, not `AbortSignal.timeout`, which Safari has only since
 * version 16. It never rejects: any failure answers status 0.
 * @param {string} path
 * @param {unknown} [body] sent as JSON; without it the request is a GET
 * @param {string} [method]
 * @param {{ timeoutMs?: number, fetch?: typeof fetch }} [options] `fetch` for tests
 * @returns {Promise<{ status: number, body: any }>}
 */
export async function requestJson(path, body, method, options = {}) {
  /** @type {AbortSignal | undefined} */
  let signal;
  let timer;
  try {
    const send = options.fetch ?? fetch;
    if (options.timeoutMs) {
      const controller = new AbortController();
      signal = controller.signal;
      timer = setTimeout(() => controller.abort(), options.timeoutMs);
    }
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
  } finally {
    clearTimeout(timer);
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
