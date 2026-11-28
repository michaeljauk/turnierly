import type { ParticipantRef } from "./types";

/** A stable string key for a participant reference. Two refs with the same key name one slot. */
export function refKey(ref: ParticipantRef): string {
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
  return ref.kind === "matchWinner" || ref.kind === "matchLoser" ? ref.matchId : undefined;
}
