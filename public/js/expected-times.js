// Expected kick-off times from real progress ("voraussichtlich 10:20"). The room puts them into
// every snapshot, and the pages compute them again once a minute with the same rules, so a field
// that waits for its Anpfiff moves its times without a new event. Pure: no page, no clock. The
// caller passes `now` as a wall-clock time of the tournament ("YYYY-MM-DDTHH:MM", `wallClock`).

/** A match counts as late, and shows an expected time, from this many minutes after its plan. */
export const LATE_MINUTES = 5;

/** Expected times are rounded up to this grid, so they move in steps of at least this size. */
export const ROUND_MINUTES = 5;

const MINUTE_MS = 60_000;
const LOCAL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * Minutes since 1970-01-01T00:00 of a wall-clock time, or NaN for anything else. The arithmetic
 * is naive like `addMinutes` in src/core/time.ts: wall-clock times carry no offset.
 *
 * @param {string | null | undefined} local
 */
export function minutesOf(local) {
  const m = LOCAL_TIME.exec(local ?? "");
  if (!m) return Number.NaN;
  const [, y, mo, d, h, mi] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) / MINUTE_MS;
}

const pad = (n) => String(n).padStart(2, "0");

/** The wall-clock time of minutes since 1970-01-01T00:00. */
function localOf(minutes) {
  const date = new Date(minutes * MINUTE_MS);
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  );
}

const roundUp = (minutes) => Math.ceil(minutes / ROUND_MINUTES) * ROUND_MINUTES;

/**
 * The wall-clock time of an instant in a timezone, "YYYY-MM-DDTHH:MM", like `scheduledAt`. Null
 * for an invalid instant or a timezone the runtime does not know: no forecast is better than one
 * that is hours off.
 *
 * @param {Date | number | string} instant
 * @param {string} timeZone IANA timezone, e.g. "Europe/Vienna".
 * @returns {string | null}
 */
export function wallClock(instant, timeZone) {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
  } catch {
    return null;
  }
  const part = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/**
 * The matches whose end a slot waits for while its team is open: the match of a winner or loser,
 * every match of a group whose rank it takes, every group match of a stage whose best-of rank it
 * takes. A decided slot names its team and waits for nothing.
 */
function feedersOf(slot, plan) {
  if (slot?.kind !== "placeholder") return [];
  const label = slot.label ?? {};
  switch (label.key) {
    case "matchWinner":
    case "matchLoser":
      return plan.matches.filter((m) => m.number === label.matchNumber);
    case "groupRank":
      return plan.matches.filter((m) => m.groupId !== null && m.groupId === label.groupId);
    case "bestOfRank":
      return plan.matches.filter((m) => m.groupId !== null && m.stageId === label.stageId);
    default:
      return [];
  }
}

const byPlan = (a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.number - b.number;

/** The matches of each field, in plan order. */
function fieldsOf(matches) {
  const fields = new Map();
  for (const m of [...matches].sort(byPlan))
    fields.set(m.field, [...(fields.get(m.field) ?? []), m]);
  return [...fields.values()];
}

/**
 * The ids of the matches left open: not started, and planned before the latest started match of
 * their field (a team that is late, a match played out of order). The hall played past them, so
 * nobody knows when, or whether, they are played.
 */
function leftOpen(matches) {
  return new Set(
    fieldsOf(matches).flatMap((field) => {
      const played = field.findLastIndex((m) => m.status !== "scheduled");
      return field
        .slice(0, Math.max(played, 0))
        .filter((m) => m.status === "scheduled")
        .map((m) => m.id);
    }),
  );
}

/**
 * Expected kick-off of every match that has not started, from the recorded start and end times of
 * the others. Each such match, in plan order, starts at the latest of:
 * 1. its planned time: early finishes never pull a match forward, people arrive by the plan;
 * 2. now: a match that has not started cannot start in the past;
 * 3. its field ready: the end of the field's previous match plus that match's break;
 * 4. both teams ready: the end of each team's previous match plus its break, on any field;
 * 5. its sources decided: the end of every match that decides an open slot, plus its break.
 *
 * A match left open (`leftOpen`) gets no expected time and holds neither its field nor its teams,
 * so the matches behind it keep their pace. A match whose slot it decides still waits for it: the
 * left-open match ends at the earliest at now plus its length.
 *
 * A live match ends at its start plus its length, or now when it runs longer; a final match at
 * its recorded end. A match of an older room without recorded times ends by its plan.
 *
 * `at` is what people see: the planned time while the match is less than `LATE_MINUTES` behind,
 * else the expected start rounded up to `ROUND_MINUTES`. Both only move forward while time
 * passes and nothing else changes, so a shown time never creeps back and forth. `notBefore`
 * marks a match whose open slots wait for a match that has not started: its time is a lower
 * bound ("ab 12:30"), not a forecast. `start` is the expected start before rounding.
 *
 * @param {{ stages: { id: string, matchMinutes: number, pauseMinutes: number }[],
 *   matches: import("./expected-times").PlanMatch[] }} plan
 * @param {string} now Wall-clock time of the tournament.
 * @returns {Record<string, { start: string, at: string, notBefore: boolean }>}
 */
export function expectedTimes(plan, now) {
  const nowMinutes = minutesOf(now);
  if (Number.isNaN(nowMinutes)) return {};
  const stages = new Map(plan.stages.map((s) => [s.id, s]));
  const length = (m) => stages.get(m.stageId)?.matchMinutes ?? 0;
  const pause = (m) => stages.get(m.stageId)?.pauseMinutes ?? 0;
  /** When a field or a team is ready for its next match, in minutes. */
  const fieldReady = new Map();
  const teamReady = new Map();
  /** Expected end of every match, in minutes. */
  const ends = new Map();
  const teamsOf = (m) =>
    [m.home, m.away].flatMap((slot) => (slot?.kind === "team" ? [slot.teamId] : []));
  const later = (map, key, minutes) => map.set(key, Math.max(map.get(key) ?? -Infinity, minutes));
  const occupy = (m, end) => {
    ends.set(m.id, end);
    later(fieldReady, m.field, end + pause(m));
    for (const team of teamsOf(m)) later(teamReady, team, end + pause(m));
  };

  const sorted = [...plan.matches].sort(byPlan);
  const open = leftOpen(sorted);
  for (const m of sorted) {
    if (m.status === "scheduled") continue;
    const planned = minutesOf(m.scheduledAt);
    const started = minutesOf(m.startedAt);
    const start = Number.isNaN(started) ? planned : started;
    if (m.status === "live") {
      occupy(m, Math.max(nowMinutes, start + length(m)));
    } else {
      const finished = minutesOf(m.finishedAt);
      occupy(m, Number.isNaN(finished) ? start + length(m) : finished);
    }
  }

  /** @type {Record<string, { start: string, at: string, notBefore: boolean }>} */
  const result = {};
  for (const m of sorted) {
    if (m.status !== "scheduled") continue;
    const planned = minutesOf(m.scheduledAt);
    if (open.has(m.id)) {
      ends.set(m.id, Math.max(planned, nowMinutes) + length(m));
      continue;
    }
    const feeders = [...feedersOf(m.home, plan), ...feedersOf(m.away, plan)];
    const sourcesReady = feeders.map((f) => (ends.get(f.id) ?? plannedEnd(f)) + pause(f));
    const start = Math.max(
      planned,
      nowMinutes,
      fieldReady.get(m.field) ?? -Infinity,
      ...teamsOf(m).map((team) => teamReady.get(team) ?? -Infinity),
      ...sourcesReady,
    );
    occupy(m, start + length(m));
    result[m.id] = {
      start: localOf(start),
      at: localOf(start - planned < LATE_MINUTES ? planned : roundUp(start)),
      notBefore: feeders.some((f) => f.status === "scheduled"),
    };
  }
  return result;

  /** The planned end of a source that comes after its match in the plan: a plan in disorder. */
  function plannedEnd(m) {
    return minutesOf(m.scheduledAt) + length(m);
  }
}

/**
 * The snapshot with `expectedAt` and `expectedNotBefore` of every match computed for `now`: the
 * room calls it for each snapshot, the pages again once a minute. A match that runs or is over,
 * a match left open, a tournament whose organiser switched expected times off (`tournament.showExpectedTimes`) and
 * an unknown `now` get null and false.
 *
 * @template {{ tournament: { showExpectedTimes?: boolean }, stages: object[],
 *   matches: import("./expected-times").PlanMatch[] }} S
 * @param {S} snapshot
 * @param {string | null} now
 * @returns {S}
 */
export function withExpectedTimes(snapshot, now) {
  const shown = snapshot.tournament?.showExpectedTimes !== false && now !== null;
  const forecast = shown ? expectedTimes(snapshot, now) : {};
  return {
    ...snapshot,
    matches: snapshot.matches.map((m) => ({
      ...m,
      expectedAt: forecast[m.id]?.at ?? null,
      expectedNotBefore: forecast[m.id]?.notBefore ?? false,
    })),
  };
}

/**
 * The first open match of each field after the field's latest started match, in plan order. A
 * match left open earlier in the plan (`leftOpen`) is not the next match of its field: it says
 * nothing about the pace of the day.
 */
function nextOpenMatches(matches) {
  const open = leftOpen(matches);
  return fieldsOf(matches).flatMap((field) => {
    const next = field.find((m) => m.status === "scheduled" && !open.has(m.id));
    return next ? [next] : [];
  });
}

/** The delay of a match that shows an expected time, rounded down to `ROUND_MINUTES`, else 0. */
function shownDelay(match) {
  if (!match.expectedAt) return 0;
  const delay = minutesOf(match.expectedAt) - minutesOf(match.scheduledAt);
  return delay >= LATE_MINUTES ? Math.floor(delay / ROUND_MINUTES) * ROUND_MINUTES : 0;
}

/**
 * How far the tournament is behind its plan, in minutes: the smallest delay of the next open
 * match of each field, so the line never claims more than every field has lost. A delay is
 * rounded down to `ROUND_MINUTES` (its expected time is rounded up, so "ca. 15 Min." stays close
 * to the real delay). Zero while a field shows no expected time for its next match.
 *
 * @param {{ matches: { scheduledAt: string, number: number, field: number, status: string,
 *   expectedAt?: string | null }[] }} snapshot
 * @returns {number}
 */
export function minutesBehind(snapshot) {
  const delays = nextOpenMatches(snapshot.matches).map(shownDelay);
  return delays.length === 0 ? 0 : Math.min(...delays);
}
