import type { Visibility } from "./commands";

/** Who sent a command. Stored in the audit log of the room. */
export type Actor = { kind: "admin"; userId: string } | { kind: "helper"; linkId: string };

export interface HelperLinkInfo {
  id: string;
  label: string;
  /** The field whose helper uses the link. Absent for a link of the whole tournament. */
  field?: number;
  createdAt: string;
  revokedAt: string | null;
}

/** Registry facts the room keeps next to the tournament state. D1 holds a copy for listing. */
export interface RoomMeta {
  tournamentId: string;
  orgId: string;
  slug: string;
  name: string;
  /** Tournament day, "YYYY-MM-DD". */
  date: string;
  venue: string | null;
  visibility: Visibility;
  createdAt: string;
  helperLinks: HelperLinkInfo[];
  /** Sponsor shown under the tournament name. Absent in rooms created before it existed. */
  sponsor?: Sponsor | null;
  /**
   * Hide group tables and the final ranking in every public view and the public API, e.g. for
   * youth tournaments. Absent means false.
   */
  hideRanking?: boolean;
}

export interface Sponsor {
  name: string;
  /** An https URL of a logo image, or null. */
  logoUrl: string | null;
}

/** The token of a link that still works. Organisers only; null when it cannot be shown again. */
export interface HelperLinkToken {
  linkId: string;
  token: string | null;
  /** The field of the link, as in `HelperLinkInfo`. Absent for an older link without one. */
  field?: number;
}
