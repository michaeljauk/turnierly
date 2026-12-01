import type { TournamentState } from "../core/types";

/** What a tournament still needs before the public can see it. */
export const PUBLISH_BLOCKERS = ["teams", "plan"] as const;
export type PublishBlocker = (typeof PUBLISH_BLOCKERS)[number];

/** The blockers of a state, in the order an organiser fixes them. Empty when it can go public. */
export function publishBlockers(
  state: Pick<TournamentState, "teams" | "matches">,
): PublishBlocker[] {
  const missing: PublishBlocker[] = [];
  if (state.teams.length === 0) missing.push("teams");
  if (state.matches.length === 0) missing.push("plan");
  return missing;
}
