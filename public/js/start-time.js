// The start date and time of a new tournament. The create form skips the browser's own checks
// (`novalidate`), so an empty field would reach the server as a broken date. Pure, so that a test
// can run it without a page.

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * True for a real calendar day in the form the date input gives: YYYY-MM-DD.
 * @param {string} text
 */
function isCalendarDay(text) {
  const match = DATE.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Which field of the start is wrong, as a key of the page text, or null. The date is checked
 * first: the organiser fixes the fields from top to bottom.
 * @param {{ date: string, time: string }} start
 * @returns {"date" | "time" | null}
 */
export function startProblem({ date, time }) {
  if (!isCalendarDay(date)) return "date";
  if (!TIME.test(time)) return "time";
  return null;
}
