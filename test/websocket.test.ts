import { describe, expect, it } from "vitest";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";

interface Message {
  type: string;
  version: number;
  snapshot: { version: number; matches: { id: string; score: unknown }[]; issues?: unknown };
}

/** Opens a WebSocket through the Worker and collects its messages. */
async function connect(path: string, cookie?: string) {
  const res = await call(path, {
    headers: { upgrade: "websocket" },
    ...(cookie ? { cookie } : {}),
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  if (!ws) throw new Error("no websocket");
  const messages: Message[] = [];
  const waiters: (() => void)[] = [];
  ws.addEventListener("message", (event) => {
    messages.push(JSON.parse(String(event.data)) as Message);
    for (const w of waiters.splice(0)) w();
  });
  ws.accept();
  const next = async (count: number): Promise<Message> => {
    while (messages.length < count) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no message in time")), 5000);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return messages[count - 1] as Message;
  };
  return { ws, messages, next };
}

describe("websocket", () => {
  it("sends the snapshot on connect and after every write", async () => {
    const { cookie } = await signInAs();
    const { version, token } = await setUpCup(cookie, "ws-cup");
    await command(cookie, "ws-cup", {
      type: "setVisibility",
      expectedVersion: version,
      visibility: "public",
    });
    const viewer = await connect("/api/v1/tournaments/ws-cup/ws");
    const first = await viewer.next(1);
    expect(first).toMatchObject({ type: "snapshot", version: version + 1 });
    expect(first.snapshot.issues).toBeUndefined();

    const organiser = await connect("/api/v1/admin/tournaments/ws-cup/ws", cookie);
    expect((await organiser.next(1)).snapshot.issues).toEqual(expect.any(Array));

    await call(`/api/v1/helper/${token}/commands`, {
      body: { type: "startMatch", matchId: "A-r1-1" },
    });
    await call(`/api/v1/helper/${token}/commands`, {
      body: { type: "goal", matchId: "A-r1-1", side: "home", delta: 1 },
    });
    const update = await viewer.next(3);
    expect(update.version).toBe(version + 3);
    expect(update.snapshot.matches.find((m) => m.id === "A-r1-1")?.score).toEqual({
      home: 1,
      away: 0,
    });
    expect((await organiser.next(3)).version).toBe(version + 3);
    viewer.ws.close(1000, "done");
    organiser.ws.close(1000, "done");
  });

  it("refuses the organiser socket without a session and a draft's public socket", async () => {
    const { cookie } = await signInAs();
    await setUpCup(cookie, "ws-draft");
    const anonymous = await call("/api/v1/admin/tournaments/ws-draft/ws", {
      headers: { upgrade: "websocket" },
    });
    expect(anonymous.status).toBe(401);
    const draft = await call("/api/v1/tournaments/ws-draft/ws", {
      headers: { upgrade: "websocket" },
    });
    expect(draft.status).toBe(404);
    expect((await json(draft)).code).toBe("notFound");
  });
});
