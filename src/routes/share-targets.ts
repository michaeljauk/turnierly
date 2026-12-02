import { helperLinkUrl } from "../../public/js/helper-view.js";
import type { HelperLinkToken } from "../room/types";

/**
 * The addresses of the organiser's share page, as absolute URLs. They start with the public
 * origin of the instance (`publicOrigin`), so a self-hosted instance shows its own address and no
 * host is written into the code. Helper URLs exist only here: the Worker builds them for an organiser session and never
 * for a public, TV or helper response.
 */
export interface ShareTargets {
  /** The public plan, for parents and spectators. */
  plan: string;
  /** The hall TV: tables, live and next matches. */
  tv: string;
  /** The hall TV with the whole schedule only. */
  tvSchedule: string;
  print: string;
  /** The widget for the club website. */
  embed: string;
  /** Links that still work. `url` is null when the token cannot be shown again. */
  helpers: { linkId: string; url: string | null }[];
}

export interface ShareTargetsInput {
  /** The public origin of the instance, from `publicOrigin`. */
  origin: string;
  slug: string;
  helperLinks: readonly HelperLinkToken[];
}

export function shareTargets({ origin, slug, helperLinks }: ShareTargetsInput): ShareTargets {
  const plan = `${origin}/t/${slug}`;
  return {
    plan,
    tv: `${plan}/tv`,
    tvSchedule: `${plan}/tv?ansicht=voll`,
    print: `${plan}/print`,
    embed: `${plan}/embed`,
    // A link of a field opens that field only (`?field=N`).
    helpers: helperLinks.map(({ linkId, token, field }) => ({
      linkId,
      url: token === null ? null : helperLinkUrl({ origin, token, field: field ?? null }),
    })),
  };
}
