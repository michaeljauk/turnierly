import { describe, expect, it } from "vitest";
import { activityLine } from "../public/js/activity.js";
import { fieldNounOf, nounSlots } from "../public/js/fields.js";
import { format, messagesFor } from "../src/i18n";
import { adminCommandSchema, resultCommandSchema } from "../src/room/commands";
import type { AdminSnapshot } from "../src/room/snapshot";
import type { AuditEntry } from "../src/tournament-room";
import { baseSettings, call, command, json, setUpCup, signInAs } from "./helpers/api";

/**
 * The activity list of the organiser page in plain German. The entries come from real rooms: one
 * cup that runs through most commands and one that builds a follow-up round, so that every
 * command kind of the room has an entry.
 */

const de = messagesFor("de").ui;
const KINDS = [
  "create",
  ...adminCommandSchema.options.map((o) => o.shape.type.value),
  ...resultCommandSchema.options.map((o) => o.shape.type.value),
];

type Line = Parameters<typeof activityLine>[0];
const fmt = (template: string, values: Record<string, string | number>) =>
  format("de", template, values);

async function state(cookie: string, slug: string): Promise<AdminSnapshot> {
  return json<AdminSnapshot>(await call(`/api/v1/admin/tournaments/${slug}/state`, { cookie }));
}

async function run(cookie: string, slug: string, cmd: Record<string, unknown>): Promise<void> {
  const { version } = await state(cookie, slug);
  const res = await command(cookie, slug, { ...cmd, expectedVersion: version });
  if (res.status !== 200) throw new Error(`${String(cmd.type)}: ${await res.text()}`);
}

const helper = (token: string, body: Record<string, unknown>) =>
  call(`/api/v1/helper/${token}/commands`, { body });

/** What admin.js passes to `activityLine`: names of matches, sides and links of the state. */
function viewOf(snap: AdminSnapshot): Line["view"] {
  const name = (p: AdminSnapshot["matches"][number]["home"]) =>
    p.kind === "team" ? (snap.teams.find((t) => t.id === p.teamId)?.name ?? null) : "Platzhalter";
  return {
    matchNumber: (id) => snap.matches.find((m) => m.id === id)?.number ?? null,
    sideName: (id, side) => {
      const match = snap.matches.find((m) => m.id === id);
      return match ? name(match[side]) : null;
    },
    linkLabel: (id) => snap.helperLinks.find((l) => l.id === id)?.label ?? null,
    nouns: () => nounSlots(de, fieldNounOf(snap)).nouns,
  };
}

async function linesOf(cookie: string, slug: string) {
  const audit = await json<{ entries: AuditEntry[] }>(
    await call(`/api/v1/admin/tournaments/${slug}/audit?limit=100`, { cookie }),
  );
  const view = viewOf(await state(cookie, slug));
  return audit.entries.map((entry) => ({
    entry,
    line: activityLine({ entry: entry as unknown as Line["entry"], view, audit: de.audit, fmt }),
  }));
}

/** One cup through most commands, the match commands by a helper link and by the organiser. */
async function runCup(cookie: string, slug: string) {
  const { token, linkId } = await setUpCup(cookie, slug);
  await run(cookie, slug, {
    type: "updateSettings",
    // A level group match records a shoot-out only when the tiebreak order uses one.
    settings: { ...baseSettings, tiebreakOrder: ["points", "goalDifference", "penalties", "lots"] },
  });
  await run(cookie, slug, {
    type: "updateDetails",
    name: "Hallencup",
    date: "2027-01-09",
    venue: "Halle",
    sponsor: null,
    hideRanking: false,
  });
  await run(cookie, slug, { type: "renameTeam", teamId: "a1", name: "FC Alpha", shortName: null });
  const groupMatches = (await state(cookie, slug)).matches.filter((m) => m.groupId !== null);
  const [first, second, ...rest] = groupMatches.map((m) => m.id);
  await run(cookie, slug, {
    type: "reorderMatches",
    stageId: "groups",
    order: [second, first, ...rest],
  });
  await run(cookie, slug, {
    type: "setRankOverride",
    groupId: "A",
    teamId: "a1",
    rank: 1,
    reason: "Losentscheid",
  });
  await run(cookie, slug, { type: "setShootout", groupId: "A", teamIds: ["a1", "a2"] });
  await run(cookie, slug, { type: "drawLots" });
  await run(cookie, slug, { type: "setVisibility", visibility: "public" });
  await run(cookie, slug, { type: "setVisibility", visibility: "draft" });
  const matchId = "A-r1-1";
  await helper(token, { type: "startMatch", matchId });
  await helper(token, { type: "goal", matchId, side: "home", delta: 1 });
  await helper(token, { type: "goal", matchId, side: "away", delta: 1 });
  await helper(token, { type: "goal", matchId, side: "home", delta: -1 });
  await run(cookie, slug, { type: "setScore", matchId, score: { home: 1, away: 1 } });
  await run(cookie, slug, { type: "setPenalties", matchId, penalties: { home: 4, away: 3 } });
  await helper(token, { type: "finishMatch", matchId });
  await run(cookie, slug, { type: "undo", matchId });
  await run(cookie, slug, { type: "revokeHelperLink", linkId });
}

/** A cup whose final round is a further group round, then cleared and replaced. */
async function runRoundCup(cookie: string, slug: string) {
  await setUpCup(cookie, slug);
  await run(cookie, slug, { type: "clearStage", stageId: "finals" });
  const { state: current } = await state(cookie, slug);
  await run(cookie, slug, {
    type: "setStages",
    stages: [
      ...current.stages.filter((s) => s.id === "groups"),
      { id: "round2", kind: "group", order: 2, matchMinutes: 10, pauseMinutes: 5, fields: 1 },
    ],
  });
  await run(cookie, slug, {
    type: "setFollowUpGroups",
    stageId: "round2",
    sourceStageId: "groups",
    ranks: [1, 2],
    names: ["Finalrunde"],
    placesFrom: 1,
  });
  await run(cookie, slug, {
    type: "replaceFinalRound",
    sourceStageId: "groups",
    round: { kind: "none" },
  });
}

/** Words of the room that a volunteer must not read. */
const ENGLISH_WORDS =
  /\b(?:goal|match|helper|link|undo|token|start|finish|rename|score|visibility|stage|group|set|draw|lots|reorder|rotate|revoke|settings|details|teams|create|created|published|bracket|override|shootout)\b/i;

describe("activity list in plain German", () => {
  it("has a plain sentence for every command kind of the room", async () => {
    const { cookie } = await signInAs();
    await runCup(cookie, "act-cup");
    await runRoundCup(cookie, "act-round");
    const lines = [...(await linesOf(cookie, "act-cup")), ...(await linesOf(cookie, "act-round"))];

    expect([...new Set(lines.map((l) => l.entry.type))].sort()).toEqual([...KINDS].sort());
    for (const { entry, line } of lines) {
      const why = `${entry.type}: ${line}`;
      expect(line, why).not.toBe(
        fmt(de.audit.line, { who: de.audit.organiser, what: de.audit.unknown }),
      );
      for (const kind of KINDS) expect(line, why).not.toContain(kind);
      expect(line, why).not.toMatch(ENGLISH_WORDS);
      expect(line, why).not.toMatch(/[0-9a-f]{16,}|\{\w+\}/);
      for (const id of [entry.subject, entry.actor.kind === "helper" ? entry.actor.linkId : null]) {
        if (id) expect(line, why).not.toContain(id);
      }
    }
  });

  it("names who did it and what happened, like a chat", async () => {
    const { cookie } = await signInAs();
    await runCup(cookie, "act-chat");
    const lines = (await linesOf(cookie, "act-chat")).map((l) => l.line);
    const snap = await state(cookie, "act-chat");
    const played = snap.matches.find((m) => m.id === "A-r1-1");
    const home = snap.teams.find(
      (t) => played?.home.kind === "team" && t.id === played.home.teamId,
    );
    expect(lines).toContain(
      `Helfer Feld 1: Tor für ${home?.name}, Spiel ${played?.number}, jetzt 1:0`,
    );
    expect(lines).toContain(
      `Helfer Feld 1: Tor für ${home?.name} zurückgenommen, Spiel ${played?.number}, jetzt 0:1`,
    );
    expect(lines).toContain("Turnierleitung: Helferlink Feld 1 beendet");
    expect(lines).toContain("Turnierleitung: Turnier veröffentlicht");
    expect(lines).toContain(
      `Turnierleitung: Spielstand von Spiel ${played?.number} auf 1:1 gesetzt`,
    );
  });

  it("says a generic sentence for a kind it does not know", () => {
    const entry = {
      actor: { kind: "admin" },
      type: "somethingNew",
      subject: null,
      command: null,
      after: null,
    } as unknown as Line["entry"];
    const view: Line["view"] = {
      matchNumber: () => null,
      sideName: () => null,
      linkLabel: () => null,
      nouns: () => "Felder",
    };
    expect(activityLine({ entry, view, audit: de.audit, fmt })).toBe(
      "Turnierleitung: Eine Änderung wurde gespeichert.",
    );
  });

  it("names the playing areas by the word of the tournament", () => {
    const entry = {
      actor: { kind: "admin" },
      type: "setStages",
      subject: null,
      command: null,
      after: null,
    } as unknown as Line["entry"];
    const view: Line["view"] = {
      matchNumber: () => null,
      sideName: () => null,
      linkLabel: () => null,
      nouns: () => nounSlots(de, "table").nouns,
    };
    expect(activityLine({ entry, view, audit: de.audit, fmt })).toBe(
      "Turnierleitung: Spielzeit, Pausen und Tische gespeichert",
    );
  });
});
