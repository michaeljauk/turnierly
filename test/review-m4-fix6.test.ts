/**
 * Cold review of fix round 6 (8e85fc8 on d90b88a). Each test asserts the invariant; a failing
 * test is a finding. Fix round 7 fixed R1 and R2 and keeps them as permanent tests. The probe R3
 * (records written by d90b88a) is gone: d90b88a was never pushed, so no phone has such records.
 */
import { describe, expect, it } from "vitest";
import { abandonUndo, canUndo, recordAnswer, UNDONE_KEY } from "../public/js/policy.js";
import type { AdminSnapshot } from "../src/room/snapshot";
import { call, json, setUpCup, signInAs } from "./helpers/api";
import { HelperPhone } from "./helpers/helper-phone";

async function score(cookie: string, slug: string, matchId: string) {
  const state = await json<AdminSnapshot>(
    await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }),
  );
  return state.state.matches.find((m) => m.id === matchId)?.score;
}

describe("review m4-fix6: undo queued behind a discarded result entry", () => {
  it("R1 control: the discarded goal was stored, the undo behind it takes back that goal", async () => {
    const { cookie } = await signInAs();
    const slug = "rv6-r1-control";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    // A second goal by mistake, the undo pressed right after it, both queued.
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    // The room stores the goal, the answer is lost, then server errors: discarded.
    await phone.sendFirst(true);
    phone.discardFirst();
    expect((await phone.sendFirst())?.status).toBe(200);
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  });

  it("R1 the discarded goal was never stored: the undo behind it must not take back the earlier goal", async () => {
    const { cookie } = await signInAs();
    const slug = "rv6-r1-unsent";
    const { token } = await setUpCup(cookie, slug);
    const matchId = "A-r1-1";
    const phone = new HelperPhone(token, "phone-a");
    phone.enqueue({ type: "startMatch", matchId });
    await phone.sendFirst();
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    await phone.sendFirst();
    // The helper means: "that second goal was wrong, undo it".
    phone.enqueue({ type: "goal", matchId, side: "home", delta: 1 });
    phone.enqueue({ type: "undo", matchId });
    // The second goal never reaches the room; the helper discards it.
    phone.discardFirst();
    await phone.sendFirst();
    // The first goal was meant and must stay.
    expect(await score(cookie, slug, matchId)).toEqual({ home: 1, away: 0 });
  });
});

describe("review m4-fix6: two tabs, abandonUndo on an entry the other tab already handled", () => {
  it("R2 a late refusal in tab B keeps tab A's fresh entry and the undo it covers", () => {
    const matchId = "A-r1-1";
    const u1 = { clientId: "u1-client-id", command: { type: "undo", matchId } };
    const g3 = { clientId: "g3-client-id", command: { type: "goal", matchId } };
    const u2 = { clientId: "u2-client-id", command: { type: "undo", matchId } };
    // Both tabs sent U1 and both get 409. Tab A handles its answer first.
    const tabA = abandonUndo({ [matchId]: [10] }, [u1, g3, u2], u1);
    expect(tabA.queue).toEqual([g3, u2]);
    expect(tabA.dropped).toEqual([]);
    // Tab A sends G3; the room stores it at version 20.
    const entries = recordAnswer(tabA.entries, g3.command, { changed: true, version: 20 });
    expect(entries[matchId]).toEqual([20]);
    expect(canUndo(entries, [u2], matchId)).toBe(false); // 1 own - 1 queued undo
    // Tab A's request for U2 is in flight. Tab B's refusal for U1 arrives now.
    const tabB = abandonUndo(entries, [u2], u1);
    // U2 is covered by G3 (decided rule): it must stay, and G3's version must stay.
    expect(tabB.dropped).toEqual([]);
    expect(tabB.queue).toEqual([u2]);
    expect(tabB.entries[matchId]).toEqual([20]);
    expect(tabB.entries[UNDONE_KEY]).toEqual([10]);
  });
});
