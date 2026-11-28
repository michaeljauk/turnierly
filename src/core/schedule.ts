import { expandRef, isParticipantRef, refKey, sourceMatchId } from "./refs";
import { normalizeState } from "./normalize";
import { addMinutes, isLocalDateTime, toMinutes } from "./time";
import type { Group, LocalDateTime, Match, ParticipantRef, Stage, TournamentState } from "./types";

/** A match before it has a slot, a field, a time and a number. */
export interface MatchSpec {
  id: string;
  stageId: string;
  groupId?: string;
  round: number;
  home: ParticipantRef;
  away: ParticipantRef;
  decides?: { winner: number; loser: number };
}

export interface ScheduleOptions {
  start: LocalDateTime;
  /** Display number of the first match. Continue the numbering across stages. */
  firstNumber?: number;
}

/**
 * Round robin by the circle method. With an odd count one entrant rests each round (seed 1
 * in the first round); otherwise the first round pairs seed 1 with the last seed. `double` adds a second leg with home and away swapped.
 */
export function roundRobin<T>(
  entrants: readonly T[],
  options: { double?: boolean } = {},
): [T, T][][] {
  const slots: (T | null)[] = [...entrants];
  if (slots.length < 2) return [];
  if (slots.length % 2 === 1) slots.push(null);
  const n = slots.length;
  const rounds: [T, T][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs: [T, T][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = slots[i] ?? null;
      const b = slots[n - 1 - i] ?? null;
      if (a === null || b === null) continue;
      // Every entrant passes each position once. The upper row is home; the fixed entrant
      // alternates. So home and away differ by at most one per entrant.
      const swap = i === 0 && r % 2 === 1;
      pairs.push(swap ? [b, a] : [a, b]);
    }
    rounds.push(pairs);
    // Keep slot 0 fixed and rotate the others clockwise.
    const last = slots.pop() as T | null;
    slots.splice(1, 0, last);
  }
  if (options.double) {
    const second = rounds.map((pairs) => pairs.map(([a, b]): [T, T] => [b, a]));
    rounds.push(...second);
  }
  return rounds;
}

/**
 * Round robin specs for every group of a stage, two legs when `stage.legs` is 2. Ids are
 * stable: `<groupId>-r<round>-<index>`.
 */
export function groupStageSpecs(stage: Stage, groups: readonly Group[]): MatchSpec[] {
  const specs: MatchSpec[] = [];
  for (const group of groups) {
    if (group.stageId !== stage.id) continue;
    roundRobin(group.entrants, { double: stage.legs === 2 }).forEach((pairs, r) => {
      pairs.forEach(([home, away], i) => {
        specs.push({
          id: `${group.id}-r${r + 1}-${i + 1}`,
          stageId: stage.id,
          groupId: group.id,
          round: r + 1,
          home,
          away,
        });
      });
    });
  }
  return specs;
}

/** Union of `expandRef` over refs. */
function matchKeys(
  refs: readonly ParticipantRef[],
  sources: (matchId: string) => readonly ParticipantRef[] | undefined,
): Set<string> {
  const keys = new Set<string>();
  for (const ref of refs) for (const k of expandRef(ref, sources)) keys.add(k);
  return keys;
}

interface Placed {
  spec: MatchSpec;
  slot: number;
  field: number;
}

/**
 * Packs specs into time slots over the stage's fields. Hard rules: a participant plays at most
 * once per slot, and a winner or loser ref plays only after its source match. Soft rules, in
 * this order: no back-to-back matches, groups take turns, rounds stay in order, the longest
 * waiting participants play first. Ties fall back to the input order, so the output is
 * deterministic.
 */
export function packSlots(specs: readonly MatchSpec[], fields: number): Placed[] {
  if (fields < 1) throw new RangeError("a stage needs at least one field");
  const byId = new Map(specs.map((s) => [s.id, s]));
  const sourcesOf = (id: string): ParticipantRef[] | undefined => {
    const s = byId.get(id);
    return s ? [s.home, s.away] : undefined;
  };
  const groupOrder = [...new Set(specs.map((s) => s.groupId ?? s.stageId))];
  const groupIndex = new Map(groupOrder.map((g, i) => [g, i]));

  // Rest keys include the participants a winner or loser ref can stand for.
  const restKeysMemo = new Map<string, Set<string>>();
  const restKeys = (spec: MatchSpec): Set<string> => {
    const cached = restKeysMemo.get(spec.id);
    if (cached) return cached;
    const keys = matchKeys([spec.home, spec.away], sourcesOf);
    restKeysMemo.set(spec.id, keys);
    return keys;
  };

  const remaining = specs.map((spec, seq) => ({ spec, seq }));
  const placed: Placed[] = [];
  const slotOf = new Map<string, number>();
  const lastSlot = new Map<string, number>();
  let pointer = 0;

  for (let slot = 0; remaining.length > 0; slot++) {
    const used = new Set<string>();
    const inSlot: MatchSpec[] = [];
    const minRound = new Map<string, number>();
    for (const { spec } of remaining) {
      const g = spec.groupId ?? spec.stageId;
      minRound.set(g, Math.min(minRound.get(g) ?? Infinity, spec.round));
    }

    for (let field = 1; field <= fields; field++) {
      let best: { index: number; key: number[] } | undefined;
      remaining.forEach(({ spec, seq }, index) => {
        const keys = [refKey(spec.home), refKey(spec.away)];
        if (keys.some((k) => used.has(k))) return;
        const ready = [spec.home, spec.away].every((ref) => {
          const source = sourceMatchId(ref);
          if (source === undefined || !byId.has(source)) return true;
          const s = slotOf.get(source);
          return s !== undefined && s < slot;
        });
        if (!ready) return;
        const g = spec.groupId ?? spec.stageId;
        const rk = [...restKeys(spec)];
        const backToBack = rk.filter((k) => lastSlot.get(k) === slot - 1).length;
        const turn =
          ((((groupIndex.get(g) ?? 0) - pointer) % groupOrder.length) + groupOrder.length) %
          groupOrder.length;
        const lateness = spec.round - (minRound.get(g) ?? spec.round);
        const minWait = rk.reduce(
          (min, k) => Math.min(min, slot - (lastSlot.get(k) ?? -1_000_000)),
          Infinity,
        );
        const key = [backToBack, turn, lateness, -minWait, seq];
        if (!best || compareKeys(key, best.key) < 0) best = { index, key };
      });
      if (!best) break;
      const [{ spec }] = remaining.splice(best.index, 1) as [{ spec: MatchSpec; seq: number }];
      used.add(refKey(spec.home));
      used.add(refKey(spec.away));
      inSlot.push(spec);
      placed.push({ spec, slot, field });
      slotOf.set(spec.id, slot);
      pointer = ((groupIndex.get(spec.groupId ?? spec.stageId) ?? 0) + 1) % groupOrder.length;
    }

    if (inSlot.length === 0) {
      // Only possible with a dependency cycle or a source that never gets a slot.
      throw new Error(`cannot schedule: ${remaining.map((r) => r.spec.id).join(", ")}`);
    }
    for (const spec of inSlot) for (const k of restKeys(spec)) lastSlot.set(k, slot);
  }
  return placed;
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function slotTime(stage: Stage, start: LocalDateTime, slot: number): LocalDateTime {
  return addMinutes(start, slot * (stage.matchMinutes + stage.pauseMinutes));
}

/** Turns packed specs into matches with field, time and a running number in play order. */
export function scheduleSpecs(
  stage: Stage,
  specs: readonly MatchSpec[],
  options: ScheduleOptions,
): Match[] {
  const first = options.firstNumber ?? 1;
  return packSlots(specs, stage.fields).map(({ spec, slot, field }, i) => ({
    id: spec.id,
    number: first + i,
    stageId: spec.stageId,
    ...(spec.groupId === undefined ? {} : { groupId: spec.groupId }),
    field,
    round: spec.round,
    scheduledAt: slotTime(stage, options.start, slot),
    home: spec.home,
    away: spec.away,
    score: null,
    penalties: null,
    status: "scheduled",
    ...(spec.decides === undefined ? {} : { decides: spec.decides }),
  }));
}

/** Full plan of a group stage: round robin per group, interleaved over the fields. */
export function scheduleGroupStage(
  stage: Stage,
  groups: readonly Group[],
  options: ScheduleOptions,
): Match[] {
  return scheduleSpecs(stage, groupStageSpecs(stage, groups), options);
}

export interface Conflict {
  /**
   * - participantOverlap: one participant (team or source) in two matches at the same time.
   * - fieldOverlap: two matches on one field at the same time, also across stages.
   * - sourceNotFinished: a match starts before its source ends (the feeding match, the last
   *   match of the feeding group, or the last match of the stage for best-of refs).
   * - sourceUnchecked: the source is outside the matches given, so its end is unknown. Pass
   *   the whole tournament as context to check it.
   */
  kind: "participantOverlap" | "fieldOverlap" | "sourceNotFinished" | "sourceUnchecked";
  matchId: string;
  /** The other match, or the ref key for a source. */
  detail: string;
  /** The source ref, for sourceNotFinished and sourceUnchecked. */
  source?: ParticipantRef;
}

interface Timed {
  match: Match;
  start: number;
  end: number;
  /** Direct keys of home and away. */
  direct: string[];
  /** Keys home and away can stand for, through winner and loser refs. */
  expanded: Set<string>;
}

/**
 * Tournament-wide schedule check over every match, every ref kind and every field. A source
 * must end before the match that uses it starts. Two matches overlap when their time spans
 * (start to start + match minutes of their stage) intersect. A participant overlaps when one
 * match names it directly and the other can stand for it: "winner of m1" overlaps with team A
 * if A plays m1. Winner and loser of one match do not overlap with each other. Matches with a
 * malformed time are skipped; validateTournament reports them.
 */
export function scheduleConflicts(input: {
  stages: readonly Stage[];
  matches: readonly Match[];
}): Conflict[] {
  // Same entry rule as evaluate and validate: raw stored data must not throw.
  const raw = (typeof input === "object" && input !== null ? input : {}) as Partial<typeof input>;
  const context = normalizeState({ stages: raw.stages, matches: raw.matches } as TournamentState);
  const minutesOf = new Map(context.stages.map((s) => [s.id, s.matchMinutes]));
  const all = new Map(context.matches.map((m) => [m.id, m]));
  const sourcesOf = (id: string): ParticipantRef[] | undefined => {
    const m = all.get(id);
    return m ? [m.home, m.away] : undefined;
  };
  const timed: Timed[] = context.matches
    .filter((m) => typeof m.scheduledAt === "string" && isLocalDateTime(m.scheduledAt))
    .map((m) => {
      const start = toMinutes(m.scheduledAt);
      return {
        match: m,
        start,
        end: start + (minutesOf.get(m.stageId) ?? 0),
        direct: [refKey(m.home), refKey(m.away)],
        expanded: matchKeys([m.home, m.away], sourcesOf),
      };
    });
  const byId = new Map(timed.map((t) => [t.match.id, t]));
  // Last end per group and per stage, computed once (no spread: large lists).
  const groupEnd = new Map<string, number>();
  const stageEndOf = new Map<string, number>();
  for (const t of timed) {
    if (t.match.groupId !== undefined) {
      groupEnd.set(t.match.groupId, Math.max(groupEnd.get(t.match.groupId) ?? -Infinity, t.end));
    }
    stageEndOf.set(t.match.stageId, Math.max(stageEndOf.get(t.match.stageId) ?? -Infinity, t.end));
  }
  const sourceEnd = (ref: ParticipantRef): number | undefined => {
    if (!isParticipantRef(ref)) return undefined;
    switch (ref.kind) {
      case "team":
        return undefined;
      case "matchWinner":
      case "matchLoser":
        return byId.get(ref.matchId)?.end;
      case "groupRank":
        return groupEnd.get(ref.groupId);
      case "bestOfRank":
        return stageEndOf.get(ref.stageId);
    }
  };

  const conflicts: Conflict[] = [];
  const sorted = [...timed].sort((a, b) => a.start - b.start || a.match.number - b.match.number);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i] as Timed;
    for (const ref of [a.match.home, a.match.away]) {
      const end = sourceEnd(ref);
      if (end !== undefined && end > a.start) {
        conflicts.push({
          kind: "sourceNotFinished",
          matchId: a.match.id,
          detail: refKey(ref),
          source: ref,
        });
      }
    }
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j] as Timed;
      if (b.start >= a.end) break;
      if (b.match.field === a.match.field) {
        conflicts.push({ kind: "fieldOverlap", matchId: b.match.id, detail: a.match.id });
      }
      const overlap =
        b.direct.some((k) => a.expanded.has(k)) || a.direct.some((k) => b.expanded.has(k));
      if (overlap) {
        conflicts.push({ kind: "participantOverlap", matchId: b.match.id, detail: a.match.id });
      }
    }
  }
  return conflicts;
}

/**
 * The moved matches plus every match that depends on them, directly or through a chain:
 * winner and loser refs of a moved match, group ranks of a group, best-of refs of a stage that
 * holds a moved match. Breadth-first over a reverse index, so it stays linear.
 */
function affectedBy(moved: ReadonlySet<string>, matches: readonly Match[]): Set<string> {
  const sourceKeys = (ref: ParticipantRef): string[] => {
    if (!isParticipantRef(ref)) return [];
    switch (ref.kind) {
      case "team":
        return [];
      case "matchWinner":
      case "matchLoser":
        return [`match:${ref.matchId}`];
      case "groupRank":
        return [`group:${ref.groupId}`];
      case "bestOfRank":
        return [`stage:${ref.stageId}`];
    }
  };
  const dependents = new Map<string, Match[]>();
  for (const m of matches) {
    for (const key of [...sourceKeys(m.home), ...sourceKeys(m.away)]) {
      const list = dependents.get(key);
      if (list) list.push(m);
      else dependents.set(key, [m]);
    }
  }
  const byId = new Map(matches.map((m) => [m.id, m]));
  const affected = new Set<string>();
  const queue = [...moved].flatMap((id) => byId.get(id) ?? []);
  for (const m of queue) affected.add(m.id);
  for (let qi = 0; qi < queue.length; qi++) {
    const m = queue[qi] as Match;
    const keys = [`match:${m.id}`, `stage:${m.stageId}`];
    if (m.groupId !== undefined) keys.push(`group:${m.groupId}`);
    for (const key of keys) {
      for (const d of dependents.get(key) ?? []) {
        if (affected.has(d.id)) continue;
        affected.add(d.id);
        queue.push(d);
      }
    }
  }
  return affected;
}

/** True when the ref's source is one of the given matches, or a group or stage they play in. */
function sourceInside(ref: ParticipantRef, matches: readonly Match[]): boolean {
  if (!isParticipantRef(ref)) return false;
  switch (ref.kind) {
    case "team":
      return true;
    case "matchWinner":
    case "matchLoser":
      return matches.some((m) => m.id === ref.matchId);
    case "groupRank":
      return matches.some((m) => m.groupId === ref.groupId);
    case "bestOfRank":
      return matches.some((m) => m.stageId === ref.stageId);
  }
}

/**
 * Recomputes times after a manual reorder. The array order is the new play order: matches fill
 * fields 1..F of a slot, then the next slot starts. Numbers stay as they are, because helpers
 * and printed plans refer to them. Rule breaks are reported, not repaired.
 *
 * With `context` (all stages and matches of the tournament), the check runs tournament-wide:
 * the feeding group stage, dependent matches in later stages, other stages on the same fields.
 * Without it, sources outside `ordered` cannot be checked and come back as `sourceUnchecked`.
 */
export function retime(
  stage: Stage,
  ordered: readonly Match[],
  start: LocalDateTime,
  context?: { stages: readonly Stage[]; matches: readonly Match[] },
): { matches: Match[]; conflicts: Conflict[] } {
  if (!(stage.fields >= 1)) throw new RangeError("a stage needs at least one field");
  const matches = ordered.map((m, i) => ({
    ...m,
    field: (i % stage.fields) + 1,
    scheduledAt: slotTime(stage, start, Math.floor(i / stage.fields)),
  }));
  const ids = new Set(matches.map((m) => m.id));
  if (context) {
    const merged = [...context.matches.filter((m) => !ids.has(m.id)), ...matches];
    // The passed stage wins over a stale copy in the context (e.g. new match minutes).
    const stages = [...context.stages.filter((s) => s.id !== stage.id), stage];
    // Keep what touches the moved matches or the matches that depend on them.
    const affected = affectedBy(ids, merged);
    const conflicts = scheduleConflicts({ stages, matches: merged }).filter(
      (c) => affected.has(c.matchId) || affected.has(c.detail),
    );
    return { matches, conflicts };
  }
  const conflicts = scheduleConflicts({ stages: [stage], matches });
  for (const m of matches) {
    for (const ref of [m.home, m.away]) {
      if (!sourceInside(ref, matches)) {
        conflicts.push({
          kind: "sourceUnchecked",
          matchId: m.id,
          detail: refKey(ref),
          source: ref,
        });
      }
    }
  }
  return { matches, conflicts };
}

/** Wall-clock time when the last match of the stage ends (without the pause after it). */
export function stageEnd(stage: Stage, matches: readonly Match[]): LocalDateTime | undefined {
  const times = matches.filter((m) => m.stageId === stage.id).map((m) => m.scheduledAt);
  if (times.length === 0) return undefined;
  const last = times.reduce((a, b) => (b > a ? b : a));
  return addMinutes(last, stage.matchMinutes);
}
