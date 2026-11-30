import { describe, expect, it } from "vitest";
import { de } from "../src/i18n/de";
import type { AdminSnapshot, PublicSnapshot } from "../src/room/snapshot";
import { call, command, json, setUpCup, signInAs } from "./helpers/api";

/**
 * Cold review of the UI commit (9a7d4bf) and the security fixes (61fdc40). Each test states an
 * invariant that the code breaks today.
 */

interface Answer {
  ok: boolean;
  code?: string;
  version: number;
  changed?: boolean;
  data?: Record<string, unknown> | null;
  snapshot: PublicSnapshot;
}

const helperCommand = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

async function adminState(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

async function run(cookie: string, slug: string, cmd: Record<string, unknown>): Promise<Answer> {
  const { version } = await adminState(cookie, slug);
  const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
  const body = await json<Answer>(res);
  if (res.status !== 200) throw new Error(`${String(cmd.type)}: ${JSON.stringify(body)}`);
  return body;
}

/** Plays every group match 2:0 for the team with the lower id, so a1 and b1 win their groups. */
async function playGroups(cookie: string, slug: string, token: string): Promise<void> {
  const state = await adminState(cookie, slug);
  for (const m of state.state.matches.filter(
    (x) => x.groupId !== undefined && x.stageId === "groups",
  )) {
    const homeId = m.home.kind === "team" ? m.home.teamId : "";
    const awayId = m.away.kind === "team" ? m.away.teamId : "";
    const side = homeId < awayId ? "home" : "away";
    expect((await helperCommand(token, { type: "startMatch", matchId: m.id })).status).toBe(200);
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    await helperCommand(token, { type: "goal", matchId: m.id, side, delta: 1 });
    expect((await helperCommand(token, { type: "finishMatch", matchId: m.id })).status).toBe(200);
  }
}

async function publicCup(slug: string) {
  const { cookie } = await signInAs();
  const { token } = await setUpCup(cookie, slug);
  await run(cookie, slug, { type: "setVisibility", visibility: "public" });
  return { cookie, token };
}

describe("review m4: embed page", () => {
  it("keeps the group query inside the page data block (no markup injection)", async () => {
    await publicCup("embed-inject");
    const payload = '</script><meta http-equiv=refresh content="0;url=//e.example">';
    expect(payload.length).toBeLessThanOrEqual(64);
    const res = await call(`/t/embed-inject/embed?view=table&group=${encodeURIComponent(payload)}`);
    expect(res.status).toBe(200);
    // The page may be framed anywhere, so injected markup runs on any site that embeds it.
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors *");
    const html = await res.text();
    const injected = /<meta http-equiv=refresh[^>]*>/.exec(html)?.[0] ?? null;
    expect(injected).toBeNull();
    const block = /<script type="application\/json" id="turnierwand-page">(.*?)<\/script>/s.exec(
      html,
    );
    expect(() => JSON.parse(block?.[1] ?? "")).not.toThrow();
    expect(JSON.parse(block?.[1] ?? "{}").group).toBe(payload);
  });
});

describe("review m4: hidden ranking", () => {
  it("does not list follow-up group entrants in rank order", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "hidden-follow");
    await run(cookie, "hidden-follow", { type: "clearStage", stageId: "finals" });
    const state = await adminState(cookie, "hidden-follow");
    await run(cookie, "hidden-follow", {
      type: "setStages",
      stages: [
        ...state.state.stages.filter((s) => s.id === "groups"),
        { id: "round2", kind: "group", order: 2, matchMinutes: 10, pauseMinutes: 5, fields: 1 },
      ],
    });
    await run(cookie, "hidden-follow", {
      type: "setFollowUpGroups",
      stageId: "round2",
      sourceStageId: "groups",
      ranks: [1, 2],
      names: ["Finalrunde"],
      placesFrom: 1,
    });
    await run(cookie, "hidden-follow", { type: "generateGroupSchedule", stageId: "round2" });
    await run(cookie, "hidden-follow", {
      type: "updateDetails",
      name: "FC Example Jugendcup",
      date: "2027-01-09",
      venue: null,
      sponsor: null,
      hideRanking: true,
    });
    await run(cookie, "hidden-follow", { type: "setVisibility", visibility: "public" });
    await playGroups(cookie, "hidden-follow", token);

    const snapshot = await json<PublicSnapshot>(await call("/api/v1/tournaments/hidden-follow"));
    expect(snapshot.tournament.hideRanking).toBe(true);
    const round2 = snapshot.groups.find((g) => g.stageId === "round2");
    const order = (round2?.entrants ?? []).map((p) => (p.kind === "team" ? p.teamId : "?"));
    // Rank order of the source groups (1A, 1B, 2A, 2B). With the ranking hidden, the public
    // list must not carry it: today it reads a1, b1, a2, b2, so every group winner is public.
    expect(order).not.toEqual(["a1", "b1", "a2", "b2"]);
  });
});

describe("review m4: live entry", () => {
  it("lets a helper undo its newest goal after the answer was lost and the resend was a duplicate", async () => {
    const { cookie } = await signInAs();
    const { token } = await setUpCup(cookie, "undo-dup");
    expect((await helperCommand(token, { type: "startMatch", matchId: "A-r1-1" })).status).toBe(
      200,
    );
    // First goal: answer arrives, helper.js remembers its version.
    const first = await json<Answer>(
      await helperCommand(token, {
        type: "goal",
        matchId: "A-r1-1",
        side: "home",
        delta: 1,
        clientId: "goal-one-0001",
      }),
    );
    expect(first.changed).toBe(true);
    // Second goal: the room stores it, the answer is lost (status 0 in helper.js).
    const lost = await helperCommand(token, {
      type: "goal",
      matchId: "A-r1-1",
      side: "home",
      delta: 1,
      clientId: "goal-two-0002",
    });
    expect(lost.status).toBe(200);
    // The queue resends it. The room answers duplicate with the version the goal got
    // (`data.version`), and helper.js remembers that version, so the real undo names the second
    // goal (review-m4-fix3: "sends the version of the resent goal"). This request sends the
    // older version instead, to pin the room rule that helper.js needs after it discarded an
    // entry the room did store: a later own entry named in `after` does not make the undo stale.
    const resend = await json<Answer>(
      await helperCommand(token, {
        type: "goal",
        matchId: "A-r1-1",
        side: "home",
        delta: 1,
        clientId: "goal-two-0002",
      }),
    );
    expect(resend.data?.duplicate).toBe(true);
    // The undo names the first goal's version and the second goal in `after`, as helper.js
    // enqueue() does for an entry that waited before the undo or that the helper discarded: the
    // room needs `after` to tell the second goal from another phone's goal on the same link
    // (review m4-fix2).
    const undo = await helperCommand(token, {
      type: "undo",
      matchId: "A-r1-1",
      entryVersion: first.version,
      clientId: "undo-one-0003",
      after: ["goal-two-0002"],
    });
    // The helper's own later goal does not make the undo stale (before the m4 fix round the room
    // answered 409 undoStale). Since fix round 12 the room takes back only the version the undo
    // names: the newest entry is the second goal, not the first, so the room refuses with
    // `undoNotNewest` and takes back nothing (it took back the second goal until round 11).
    expect({ status: undo.status, code: (await json(undo)).code }).toEqual({
      status: 409,
      code: "undoNotNewest",
    });
  });
});

describe("review m4: German UI", () => {
  it("has German text for every error code a helper or organiser page can show", () => {
    // errorText() falls back to "Das hat nicht geklappt: <English server message>".
    const reachable = [
      "unknownMatch", // helper queue replays a goal after the organiser rebuilt the plan
      "matchNotStarted", // setPenalties or setScore on a scheduled match
      "wrongStageKind",
      "badOrder", // reorderMatches from the schedule step
      "unknownStage",
      "unknownGroup",
      "crossSite",
      "notFound",
      "undoNotNewest", // helper undo whose entry is no longer the newest own entry
    ];
    const missing = reachable.filter((code) => !(code in de.ui.errors));
    expect(missing).toEqual([]);
  });
});
