import { type Issue, IssueList } from "./issues";
import { normalizeState } from "./normalize";
import { isParticipantRef, refKey } from "./refs";
import { evaluateTournament } from "./resolve";
import { scheduleConflicts } from "./schedule";
import { isLocalDateTime } from "./time";
import type { Group, Match, ParticipantRef, TournamentState } from "./types";

/**
 * Cross-reference checks over a whole tournament. The Durable Object runs it on every write and
 * refuses the write if an issue has severity `error`. Warnings (schedule clashes, overrides that
 * do not apply) are shown to the organiser.
 */
export function validateTournament(input: TournamentState): Issue[] {
  const state = normalizeState(input);
  const issues = new IssueList();
  const error = (code: Issue["code"], message: string, subject?: string): void =>
    issues.add({ severity: "error", code, message, ...(subject === undefined ? {} : { subject }) });
  const warning = (code: Issue["code"], message: string, subject: string): void =>
    issues.add({ severity: "warning", code, message, subject });

  // Unique ids and numbers.
  const unique = (kind: string, ids: readonly string[]): void => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) error("duplicateId", `${kind} id ${id} is used twice`, id);
      seen.add(id);
    }
  };
  unique(
    "team",
    state.teams.map((t) => t.id),
  );
  unique(
    "stage",
    state.stages.map((s) => s.id),
  );
  unique(
    "group",
    state.groups.map((g) => g.id),
  );
  unique(
    "match",
    state.matches.map((m) => m.id),
  );
  const numbers = new Set<number>();
  for (const m of state.matches) {
    if (numbers.has(m.number)) {
      error("duplicateMatchNumber", `match number ${m.number} is used twice`, m.id);
    }
    numbers.add(m.number);
  }

  // Settings.
  const order = state.settings.tiebreakOrder;
  if (order.length === 0) error("emptyTiebreakOrder", "the tiebreak order needs a criterion");
  if (new Set(order).size !== order.length) {
    error("duplicateCriterion", "a tiebreak criterion appears twice");
  }

  const teams = new Set(state.teams.map((t) => t.id));
  const stages = new Map(state.stages.map((s) => [s.id, s]));
  const groups = new Map(state.groups.map((g) => [g.id, g]));
  const matches = new Map(state.matches.map((m) => [m.id, m]));

  const checkRef = (ref: ParticipantRef, where: string): void => {
    if (!isParticipantRef(ref)) {
      error("unknownRef", `${where}: malformed source ${refKey(ref)}`, where);
      return;
    }
    switch (ref.kind) {
      case "team":
        if (!teams.has(ref.teamId))
          error("unknownTeam", `${where}: unknown team ${ref.teamId}`, where);
        return;
      case "groupRank": {
        const g = groups.get(ref.groupId);
        if (!g) error("unknownGroup", `${where}: unknown group ${ref.groupId}`, where);
        else if (ref.rank < 1 || ref.rank > g.entrants.length) {
          error("rankOutOfRange", `${where}: ${g.name} has no rank ${ref.rank}`, where);
        }
        return;
      }
      case "matchWinner":
      case "matchLoser":
        if (!matches.has(ref.matchId))
          error("unknownMatch", `${where}: unknown match ${ref.matchId}`, where);
        return;
      case "bestOfRank": {
        if (!stages.has(ref.stageId)) {
          error("unknownStage", `${where}: unknown stage ${ref.stageId}`, where);
          return;
        }
        const eligible = state.groups.filter(
          (g) => g.stageId === ref.stageId && g.entrants.length >= ref.rank,
        ).length;
        if (ref.rank < 1 || ref.position < 1 || ref.position > eligible) {
          error("rankOutOfRange", `${where}: no ${ref.position}. best of rank ${ref.rank}`, where);
        }
      }
    }
  };

  // Groups: stage, entrants, one group per participant per stage.
  const groupOfEntrant = new Map<string, string>();
  for (const g of state.groups) {
    if (!stages.has(g.stageId))
      error("unknownStage", `group ${g.id}: unknown stage ${g.stageId}`, g.id);
    const keys = new Set<string>();
    for (const e of g.entrants) {
      checkRef(e, `group ${g.id}`);
      const key = refKey(e);
      if (keys.has(key)) error("duplicateEntrant", `group ${g.id} lists ${key} twice`, g.id);
      keys.add(key);
      const stageKey = `${g.stageId}|${key}`;
      const other = groupOfEntrant.get(stageKey);
      if (other !== undefined && other !== g.id) {
        error("teamInTwoGroups", `${key} is in groups ${other} and ${g.id} of one stage`, g.id);
      }
      groupOfEntrant.set(stageKey, g.id);
    }
  }

  // Matches. Places decided by a group with placesFrom share the map with placement matches.
  const places = new Map<number, string>();
  const claimPlace = (place: number, by: string, subject: string): void => {
    const other = places.get(place);
    if (other !== undefined) {
      error("duplicatePlace", `place ${place} is decided by ${other} and ${by}`, subject);
    }
    places.set(place, by);
  };
  for (const g of state.groups) {
    if (g.placesFrom === undefined) continue;
    for (let i = 0; i < g.entrants.length; i++) claimPlace(g.placesFrom + i, `group ${g.id}`, g.id);
  }
  const pairCount = new Map<string, number>();
  for (const m of state.matches) {
    const where = `match ${m.id}`;
    if (typeof m.scheduledAt !== "string" || !isLocalDateTime(m.scheduledAt)) {
      error("invalidTime", `${where}: time ${String(m.scheduledAt)} is not YYYY-MM-DDTHH:MM`, m.id);
    }
    const level = (x: { home: number; away: number } | null): boolean =>
      x !== null && x.home === x.away;
    if (
      m.groupId === undefined &&
      m.status === "final" &&
      level(m.score) &&
      (m.penalties === null || level(m.penalties))
    ) {
      error("undecidedKnockout", `${where}: final and level without a deciding shoot-out`, m.id);
    }
    const stage = stages.get(m.stageId);
    if (!stage) error("unknownStage", `${where}: unknown stage ${m.stageId}`, m.id);
    else if (m.field < 1 || m.field > stage.fields) {
      error("fieldOutOfRange", `${where}: field ${m.field} is not in 1-${stage.fields}`, m.id);
    }
    checkRef(m.home, where);
    checkRef(m.away, where);
    if (refKey(m.home) === refKey(m.away))
      error("selfMatch", `${where}: plays against itself`, m.id);
    if (m.status === "final" && m.score === null) {
      error("finalWithoutScore", `${where}: final without a score`, m.id);
    }
    if (m.groupId !== undefined) {
      const g = groups.get(m.groupId);
      if (!g) error("unknownGroup", `${where}: unknown group ${m.groupId}`, m.id);
      else {
        if (g.stageId !== m.stageId) {
          error("groupStageMismatch", `${where}: group ${g.id} is not in stage ${m.stageId}`, m.id);
        }
        const entrantKeys = new Set(g.entrants.map(refKey));
        for (const ref of [m.home, m.away]) {
          if (!entrantKeys.has(refKey(ref))) {
            error("matchTeamNotInGroup", `${where}: ${refKey(ref)} is not in ${g.name}`, m.id);
          }
        }
      }
    }
    for (const place of m.decides ? [m.decides.winner, m.decides.loser] : []) {
      claimPlace(place, `match ${m.id}`, m.id);
    }
    // A pair that meets more often than the stage's legs would never let the group complete.
    const g = m.groupId === undefined ? undefined : groups.get(m.groupId);
    if (g) {
      const pair = [refKey(m.home), refKey(m.away)].sort().join("|");
      const key = `${g.id}|${pair}`;
      const count = (pairCount.get(key) ?? 0) + 1;
      pairCount.set(key, count);
      const legs = stages.get(g.stageId)?.legs ?? 1;
      if (count > legs) {
        error("extraMatch", `${where}: ${pair} meet more than ${legs}x in ${g.name}`, m.id);
      }
    }
  }

  // The mirror of extraMatch: a missing pairing keeps the group from ever completing. A
  // warning, because groups exist before their matches are generated.
  const matchCount = new Map<string, number>();
  for (const m of state.matches) {
    if (m.groupId !== undefined) matchCount.set(m.groupId, (matchCount.get(m.groupId) ?? 0) + 1);
  }
  for (const g of state.groups) {
    const keys = [...new Set(g.entrants.map(refKey))].sort();
    if (keys.length < 2) continue;
    if ((matchCount.get(g.id) ?? 0) === 0) {
      warning("missingMatch", `${g.name} has no matches yet`, g.id);
      continue;
    }
    const legs = stages.get(g.stageId)?.legs ?? 1;
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const pair = `${keys[i]}|${keys[j]}`;
        const count = pairCount.get(`${g.id}|${pair}`) ?? 0;
        if (count < legs) {
          warning("missingMatch", `${g.name}: ${pair} meet ${count}x of ${legs}x`, g.id);
        }
      }
    }
  }

  // A best-of ref and a group rank ref of the same rank and stage can name one team twice
  // (the best 1st is also 1st of its group). Checked per stage over everything that feeds it:
  // group entrants and the refs of matches outside groups.
  for (const target of state.stages) {
    const refs = [
      ...state.groups.filter((g) => g.stageId === target.id).flatMap((g) => g.entrants),
      ...state.matches
        .filter((m) => m.stageId === target.id && m.groupId === undefined)
        .flatMap((m) => [m.home, m.away]),
    ].filter(isParticipantRef);
    for (const best of refs) {
      if (best.kind !== "bestOfRank") continue;
      const clash = refs.find(
        (r) =>
          r.kind === "groupRank" &&
          r.rank === best.rank &&
          groups.get(r.groupId)?.stageId === best.stageId,
      );
      if (clash) {
        error(
          "overlappingSources",
          `stage ${target.id}: ${refKey(best)} and ${refKey(clash)} can name the same team`,
          target.id,
        );
      }
    }
  }

  // Overrides and shoot-out records must name teams of their group.
  const evaluation = evaluateTournament(state);
  const teamsOfGroup = (g: Group): Set<string> | undefined => {
    const list = evaluation.entrants[g.id] ?? [];
    if (list.some((p) => p.kind !== "team")) return undefined;
    return new Set(list.flatMap((p) => (p.kind === "team" ? [p.teamId] : [])));
  };
  for (const o of state.overrides) {
    const g = groups.get(o.groupId);
    const where = `override ${o.groupId}/${o.teamId}`;
    if (!g) error("unknownGroup", `${where}: unknown group`, o.groupId);
    else if (g.stageId !== o.stageId)
      error("groupStageMismatch", `${where}: wrong stage`, o.groupId);
    else if (!teams.has(o.teamId)) error("unknownTeam", `${where}: unknown team`, o.teamId);
    else if (teamsOfGroup(g)?.has(o.teamId) === false) {
      error("overrideRejected", `${where}: team is not in ${g.name}`, o.groupId);
    }
  }
  for (const s of state.shootouts ?? []) {
    const g = groups.get(s.groupId);
    const where = `shoot-out ${s.groupId}`;
    if (!g) error("unknownGroup", `${where}: unknown group`, s.groupId);
    else if (s.teamIds.length < 2 || new Set(s.teamIds).size !== s.teamIds.length) {
      error("invalidShootout", `${where}: needs at least two distinct teams`, s.groupId);
    } else {
      const members = teamsOfGroup(g);
      if (members && s.teamIds.some((t) => !members.has(t))) {
        error("invalidShootout", `${where}: names a team outside ${g.name}`, s.groupId);
      }
    }
  }

  for (const cycle of findCycles(state)) {
    error("cycle", `circular source: ${cycle.join(" -> ")}`, cycle[0]);
  }

  // Results of the evaluation: overrides that do not resolve a tie.
  for (const i of evaluation.issues) if (i.code === "overrideRejected") issues.add(i);

  for (const c of scheduleConflicts(state)) {
    issues.add({
      severity: "warning",
      code: "scheduleConflict",
      message: `${c.kind}: match ${c.matchId} with ${c.detail}`,
      subject: c.matchId,
    });
  }
  return issues.items;
}

/**
 * Cycles in the source graph. A match depends on its sources; a group depends on its entrants'
 * sources and on its matches; a best-of ref depends on every group of its stage.
 */
function findCycles(state: TournamentState): string[][] {
  const deps = new Map<string, string[]>();
  const refDeps = (ref: ParticipantRef): string[] => {
    if (!isParticipantRef(ref)) return [];
    switch (ref.kind) {
      case "team":
        return [];
      case "groupRank":
        return [`group:${ref.groupId}`];
      case "matchWinner":
      case "matchLoser":
        return [`match:${ref.matchId}`];
      case "bestOfRank":
        return [`stage:${ref.stageId}`];
    }
  };
  const byGroup = new Map<string, Match[]>();
  for (const m of state.matches) {
    if (m.groupId === undefined) continue;
    const list = byGroup.get(m.groupId);
    if (list) list.push(m);
    else byGroup.set(m.groupId, [m]);
  }
  const matchesOf = (groupId: string): Match[] => byGroup.get(groupId) ?? [];
  for (const m of state.matches)
    deps.set(`match:${m.id}`, [...refDeps(m.home), ...refDeps(m.away)]);
  for (const g of state.groups) {
    deps.set(`group:${g.id}`, [
      ...g.entrants.flatMap(refDeps),
      ...matchesOf(g.id).map((m) => `match:${m.id}`),
    ]);
  }
  for (const s of state.stages) {
    deps.set(
      `stage:${s.id}`,
      state.groups.filter((g) => g.stageId === s.id).map((g) => `group:${g.id}`),
    );
  }

  // Iterative depth-first search: a long chain of winner refs must not overflow the stack.
  const cycles: string[][] = [];
  const marks = new Map<string, "open" | "done">();
  for (const root of [...deps.keys()].sort()) {
    if (marks.has(root)) continue;
    const path: string[] = [root];
    const next: number[] = [0];
    const onPath = new Map<string, number>([[root, 0]]);
    marks.set(root, "open");
    while (path.length > 0) {
      const top = path.length - 1;
      const node = path[top] as string;
      const list = deps.get(node) ?? [];
      const i = next[top] as number;
      if (i >= list.length) {
        marks.set(node, "done");
        onPath.delete(node);
        path.pop();
        next.pop();
        continue;
      }
      next[top] = i + 1;
      const child = list[i] as string;
      const mark = marks.get(child);
      if (mark === "done") continue;
      if (mark === "open") {
        cycles.push([...path.slice(onPath.get(child) ?? 0), child]);
        continue;
      }
      marks.set(child, "open");
      onPath.set(child, path.length);
      path.push(child);
      next.push(0);
    }
  }
  return cycles;
}
