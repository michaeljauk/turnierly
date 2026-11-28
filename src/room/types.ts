import type { Visibility } from "./commands";

/** Who sent a command. Stored in the audit log of the room. */
export type Actor = { kind: "admin"; userId: string } | { kind: "helper"; linkId: string };

export interface HelperLinkInfo {
  id: string;
  label: string;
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
}
