// The one rule for team names. The room and the organiser page both import it, so a name that one
// refuses as a duplicate is never accepted by the other.

/**
 * Characters that take no space on screen and come along with text pasted from the web: zero-width
 * and direction marks, soft hyphen, joiners, variation selectors and fillers.
 */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

// Known limit: lookalike letters (Cyrillic "а" for "a") and "ß" against "SS" count as different names.

/**
 * A name as it is stored: invisible characters removed, Unicode composed (NFC), every run of white
 * space (also no-break space) one plain space, outer spaces gone. Letters and accents stay as
 * typed.
 *
 * @param {string} name
 * @returns {string}
 */
export function cleanTeamName(name) {
  return name.replace(INVISIBLE, "").normalize("NFC").replace(/\s+/gu, " ").trim();
}

/**
 * What two names must differ in to be two teams: compatibility forms (fullwidth letters) and
 * case do not count.
 *
 * @param {string} name
 * @returns {string}
 */
export function teamNameKey(name) {
  return cleanTeamName(name.normalize("NFKC")).toLocaleLowerCase("de");
}

/**
 * True when people would read both names as the same team.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameTeamName(a, b) {
  return teamNameKey(a) === teamNameKey(b);
}
