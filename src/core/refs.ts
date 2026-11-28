import type { ParticipantRef } from "./types";

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

/** True for a well-formed ref. Stored data from older versions may hold null or other shapes. */
export function isParticipantRef(value: unknown): value is ParticipantRef {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  switch (r.kind) {
    case "team":
      return isText(r.teamId);
    case "groupRank":
      return isText(r.groupId) && isCount(r.rank);
    case "matchWinner":
    case "matchLoser":
      return isText(r.matchId);
    case "bestOfRank":
      return isText(r.stageId) && isCount(r.rank) && isCount(r.position);
    default:
      return false;
  }
}

/**
 * A stable string key for a participant reference. Two refs with the same key name one slot.
 * A malformed ref gets an `invalid:` key, so callers never throw on bad data.
 */
export function refKey(ref: ParticipantRef): string {
  if (!isParticipantRef(ref)) return `invalid:${JSON.stringify(ref) ?? "undefined"}`;
  switch (ref.kind) {
    case "team":
      return `team:${ref.teamId}`;
    case "groupRank":
      return `groupRank:${ref.groupId}:${ref.rank}`;
    case "matchWinner":
      return `matchWinner:${ref.matchId}`;
    case "matchLoser":
      return `matchLoser:${ref.matchId}`;
    case "bestOfRank":
      return `bestOfRank:${ref.stageId}:${ref.rank}:${ref.position}`;
  }
}

/** The match this ref depends on, for winner and loser refs. */
export function sourceMatchId(ref: ParticipantRef): string | undefined {
  if (!isParticipantRef(ref)) return undefined;
  return ref.kind === "matchWinner" || ref.kind === "matchLoser" ? ref.matchId : undefined;
}

/**
 * Every key a ref can stand for: its own key, and for a winner or loser ref the keys of both
 * participants of the source match, recursively. "Winner of m1" can be team A if A plays m1.
 * `sources` gives the home and away refs of a known match.
 */
export function expandRef(
  ref: ParticipantRef,
  sources: (matchId: string) => readonly ParticipantRef[] | undefined,
): Set<string> {
  // Iterative on purpose: a long chain of winner refs must not overflow the stack.
  const keys = new Set<string>();
  const seen = new Set<string>();
  const stack: ParticipantRef[] = [ref];
  while (stack.length > 0) {
    const r = stack.pop() as ParticipantRef;
    keys.add(refKey(r));
    const source = sourceMatchId(r);
    if (source === undefined || seen.has(source)) continue;
    seen.add(source);
    for (const next of sources(source) ?? []) stack.push(next);
  }
  return keys;
}
