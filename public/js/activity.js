// The activity list in plain words: one sentence per entry of the audit log. Pure, so that a test
// can run it over the entries of a real room. The sentences come from the page text
// (`audit.sentences`, one per `AuditSentenceKey` of src/room/audit.ts); this module picks the
// sentence and fills its slots. Command names, ids and server text never reach the person.

// Types: activity.d.ts. `view` names what a sentence mentions: matches, their sides and links.

/** "3:1" from a score object, or null. */
const scoreOf = (value) =>
  value && typeof value === "object" && "home" in value && "away" in value
    ? `${value.home}:${value.away}`
    : null;

/**
 * The key of the sentence for an entry: its command, or the reading of the three commands that
 * read differently by their content.
 */
export function sentenceKey(entry) {
  const command = entry.command ?? {};
  if (entry.type === "goal") return command.delta === -1 ? "goalTaken" : "goal";
  if (entry.type === "setVisibility")
    return command.visibility === "public" ? "published" : "unpublished";
  return entry.type;
}

/**
 * The values for the slots of a sentence. A value the page cannot name is left out.
 */
function slotValues(entry, view, audit, fmt) {
  const command = entry.command ?? {};
  const after = entry.after ?? {};
  const subject = entry.subject;
  const score = scoreOf(after.score);
  const penalties = scoreOf(after.penalties);
  const side = command.side === "away" ? "away" : "home";
  // The subject of a match command is a match id, the subject of a link command a link id.
  const ofSubject = (name) => (subject === null ? null : name(subject));
  const values = {
    match: ofSubject(view.matchNumber),
    home: ofSubject((id) => view.sideName(id, "home")),
    away: ofSubject((id) => view.sideName(id, "away")),
    team: ofSubject((id) => view.sideName(id, side)),
    score,
    now: score ? fmt(audit.now, { score }) : "",
    penalties: penalties ?? (entry.type === "setPenalties" ? audit.penaltiesCleared : null),
    name: typeof command.name === "string" ? command.name : null,
    label: ofSubject(view.linkLabel),
    nouns: view.nouns(),
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));
}

/**
 * Who did it: the organisers, or a helper by the name of the link.
 */
function whoText(actor, view, audit, fmt) {
  if (actor.kind === "admin") return audit.organiser;
  const label = view.linkLabel(actor.linkId);
  return label ? fmt(audit.helper, { label }) : audit.helperUnnamed;
}

/**
 * One sentence for an entry, e.g. "Helfer Feld 1: Tor für FC Nordhang, Spiel 16, jetzt 1:2". An
 * entry of an unknown kind, or one whose sentence needs a value the page cannot name, gets the
 * generic sentence.
 *
 */
export function activityLine({ entry, view, audit, fmt }) {
  const template = Object.hasOwn(audit.sentences, sentenceKey(entry))
    ? audit.sentences[sentenceKey(entry)]
    : null;
  const values = slotValues(entry, view, audit, fmt);
  const slots = template ? [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]) : [];
  const what =
    template && slots.every((name) => name in values) ? fmt(template, values) : audit.unknown;
  return fmt(audit.line, { who: whoText(entry.actor, view, audit, fmt), what });
}
