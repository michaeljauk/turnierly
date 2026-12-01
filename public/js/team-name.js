// The one rule for team names. The room and the organiser page both import it, so a name that one
// refuses as a duplicate is never accepted by the other.

/** Characters that take no space on screen and come along with text pasted from the web. */
const ZERO_WIDTH = /[​-‍⁠﻿]/gu;

/**
 * A name as it is stored: Unicode composed (NFC), zero-width characters removed, every run of
 * white space (also no-break space) one plain space, outer spaces gone. Letters and accents stay
 * as typed.
 *
 * @param {string} name
 */
export function cleanTeamName(name) {
  return name.normalize("NFC").replace(ZERO_WIDTH, "").replace(/\s+/gu, " ").trim();
}

/**
 * What two names must differ in to be two teams: compatibility forms (fullwidth letters) and
 * case do not count.
 *
 * @param {string} name
 */
export function teamNameKey(name) {
  return cleanTeamName(name.normalize("NFKC")).toLocaleLowerCase("de");
}

/**
 * True when people would read both names as the same team.
 *
 * @param {string} a
 * @param {string} b
 */
export function sameTeamName(a, b) {
  return teamNameKey(a) === teamNameKey(b);
}
