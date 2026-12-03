/**
 * Codes of a refused request (`{ ok: false, code, message }`). The code is the contract: every
 * page text catalog maps each code to a sentence for people, so a page never shows `message`,
 * which is developer text with internal ids. Add a code here and the typecheck asks for its
 * text in every catalog.
 */
export const ERROR_CODES = [
  // Request and access
  "badRequest",
  "bodyTooLarge",
  "rateLimited",
  "jsonOnly",
  "crossSite",
  "forbidden",
  "signedOut",
  "notFound",
  "exists",
  "slugTaken",
  "config",
  "internal",
  "expectedWebSocket",
  // Answers the browser makes up when no answer came (net.js)
  "network",
  "timeout",
  // Sign-in
  "setupClosed",
  "passkeyExists",
  "passkeyRejected",
  "loginFailed",
  "inviteInvalid",
  // Organisation sign-in and account linking
  "pendingLinkInvalid",
  "identityLinked",
  "reauthRequired",
  "lastSignInMethod",
  "organisationSignInOnly",
  "inviteNeedsOrganisation",
  // Helper links
  "linkInvalid",
  "linkRevoked",
  "unknownLink",
  // Tournament changes
  "versionConflict",
  "invalidState",
  "stateInvalid",
  "unknownTeam",
  "duplicateTeamName",
  "unknownStage",
  "unknownGroup",
  "unknownMatch",
  "wrongStageKind",
  "groupStageMismatch",
  "sameStage",
  "noGroups",
  "stageStarted",
  "dependentStarted",
  "cannotSchedule",
  "badOrder",
  "reasonRequired",
  "alreadyDrawn",
  "notReady",
  // Results
  "matchNotLive",
  "matchNotStarted",
  "matchFinal",
  "participantsUnknown",
  "needsPenalties",
  "scoreOutOfRange",
  "notLevel",
  "penaltiesLevel",
  "penaltiesInGroupMatch",
  "penaltiesFinal",
  "nothingToUndo",
  "undoStale",
  "undoNotNewest",
  "notYourEntry",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
