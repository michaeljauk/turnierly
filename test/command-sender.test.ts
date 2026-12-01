import { describe, expect, it } from "vitest";
import { createSender } from "../public/js/command-sender.js";

/** The organiser page's one way to send a command and what it does with the answer. */

interface Snap {
  version: number;
  marker: string;
}

function senderFor(
  replies: { status: number; body: { version: number; code?: string } | null }[],
  held: Snap = { version: 5, marker: "mine" },
) {
  const state = { snap: held };
  const posted: Record<string, unknown>[] = [];
  const effects: string[] = [];
  const send = createSender<Snap>({
    post: async (command) => {
      posted.push(command as Record<string, unknown>);
      return replies.shift() ?? { status: 500, body: null };
    },
    getSnap: () => state.snap,
    setSnap: (next) => {
      state.snap = next;
    },
    reload: async () => {
      effects.push("reload");
    },
    showReloaded: () => effects.push("drawn"),
    showSaved: () => effects.push("saved"),
    showConflict: () => effects.push("conflict"),
    showProblem: (body) => effects.push(`problem:${body?.code}`),
  });
  return { send, state, posted, effects };
}

describe("send a command", () => {
  it("sends the version the page holds", async () => {
    const page = senderFor([{ status: 200, body: { version: 6 } }]);
    await page.send({ type: "setTeams" });
    expect(page.posted).toEqual([{ type: "setTeams", expectedVersion: 5 }]);
  });

  it("sends the version of an undo instead of the version the page holds", async () => {
    const page = senderFor([{ status: 200, body: { version: 8 } }], { version: 12, marker: "x" });
    await page.send({ type: "renameTeam" }, { expectedVersion: 7 });
    expect(page.posted).toEqual([{ type: "renameTeam", expectedVersion: 7 }]);
  });

  it("loads the state again after an answer, and says saved", async () => {
    const page = senderFor([{ status: 200, body: { version: 6 } }]);
    await page.send({ type: "setTeams" });
    expect(page.effects).toEqual(["reload", "saved"]);
  });

  it("keeps the view and takes the version when the page already shows the change", async () => {
    const page = senderFor([{ status: 200, body: { version: 6 } }]);
    await page.send({ type: "renameTeam" }, { reload: false, quiet: true });
    expect(page.effects).toEqual([]);
    expect(page.state.snap).toEqual({ version: 6, marker: "mine" });
  });

  it("loads the state when someone else wrote before the change", async () => {
    const page = senderFor([{ status: 200, body: { version: 8 } }]);
    await page.send({ type: "renameTeam" }, { reload: false, quiet: true });
    expect(page.effects).toEqual(["reload", "drawn"]);
  });

  it("loads the state and shows the conflict when the room refuses the version", async () => {
    const page = senderFor([{ status: 409, body: { version: 9, code: "versionConflict" } }]);
    expect(await page.send({ type: "renameTeam" })).toBeNull();
    expect(page.effects).toEqual(["reload", "conflict"]);
  });

  it("shows any other refusal as a problem without loading the state", async () => {
    const page = senderFor([{ status: 422, body: { version: 5, code: "duplicateTeamName" } }]);
    expect(await page.send({ type: "renameTeam" })).toBeNull();
    expect(page.effects).toEqual(["problem:duplicateTeamName"]);
  });
});
