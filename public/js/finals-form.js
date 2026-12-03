// The form of the final round: which fields a kind needs and the matches it makes. Pure, so that
// a test can run it without a page.

/** @typedef {"none" | "placement" | "semifinal" | "quarterfinal" | "followUp"} FinalsKind */

/** The fields of the form. The match timing (length, pause, fields) belongs to every kind but "none". */
const FIELDS = {
  none: [],
  placement: ["timing"],
  semifinal: ["thirdPlace", "placementsBelow", "timing"],
  quarterfinal: ["thirdPlace", "timing"],
  followUp: ["ranks", "groupCount", "timing"],
};

/**
 * The fields that a kind of final round needs, and no others.
 * @param {FinalsKind} kind
 * @returns {string[]}
 */
export const finalsFields = (kind) => FIELDS[kind];

/**
 * The matches that a choice makes, one sentence each, from the texts of the page (`finals`).
 * @param {{ kind: FinalsKind, groupNames: string[], thirdPlace: boolean, placementsBelow: boolean,
 *   followUpGroups: number, ranks: number[] }} choice
 * @param {Record<string, string>} texts
 * @param {(template: string, values: Record<string, string | number>) => string} fmt
 * @returns {string[]}
 */
export function finalsPreview(choice, texts, fmt) {
  const [a = "", b = ""] = choice.groupNames;
  const third = choice.thirdPlace ? [texts.previewThirdPlace ?? ""] : [];
  switch (choice.kind) {
    case "none":
      return [texts.previewNone ?? ""];
    case "placement":
      return [texts.previewPlacement ?? ""];
    case "semifinal":
      return [
        fmt(texts.previewSemifinals ?? "", { a, b }),
        ...(choice.placementsBelow ? [texts.previewPlacementsBelow ?? ""] : []),
        ...third,
        texts.previewFinal ?? "",
      ];
    case "quarterfinal":
      return [
        texts.previewQuarterfinals ?? "",
        texts.previewSemifinalsFromQuarters ?? "",
        ...third,
        texts.previewFinal ?? "",
      ];
    case "followUp":
      return [
        fmt(
          (choice.followUpGroups === 1 ? texts.previewFollowUpOne : texts.previewFollowUp) ?? "",
          {
            groups: choice.followUpGroups,
            ranks: choice.ranks.join(", "),
          },
        ),
      ];
  }
}
