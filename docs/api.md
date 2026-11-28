# turnierly API, version 1

All routes answer JSON. Paths start with `/api/v1`. Field names in v1 are stable: new fields may
appear, existing fields keep their name, type and meaning. Optional values are `null`, never
absent.

## Conventions

- **Errors** have the shape `{ "ok": false, "code": "<code>", "message": "<text>" }`. `code` is
  stable, `message` is for people and may change.
- **Writes** (`POST`) need `Content-Type: application/json` and must come from this site
  (`Sec-Fetch-Site: same-origin`, or an `Origin` header of this deployment). Other requests get
  `403 crossSite` or `415 jsonOnly`.
- **Body size**: at most 64 KB, else `413 bodyTooLarge`.
- **Headers**: every response carries `Content-Security-Policy` (`default-src 'self'; img-src
  'self' https:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'`),
  `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. Only the embed page allows
  framing (`frame-ancestors *`).
- **Times** are local wall-clock strings `YYYY-MM-DDTHH:MM` in the tournament's `timezone`.

## Public

| Method | Path                      | Answer                            |
| ------ | ------------------------- | --------------------------------- |
| GET    | `/tournaments/:slug`      | Public snapshot. 404 for a draft. |
| GET    | `/tournaments/:slug/ws`   | WebSocket with live snapshots.    |
| GET    | `/healthz` (no `/api/v1`) | `ok`                              |

`GET /tournaments/:slug` sends `ETag: "v<version>"`. A request with `If-None-Match: "v<version>"`
gets `304` without a body while nothing changed. Poll at most every 60 seconds; prefer the
WebSocket.

### WebSocket

Connect to `/tournaments/:slug/ws`. The server sends one message right away and one after every
change:

```json
{ "type": "snapshot", "version": 42, "snapshot": { "...": "public snapshot" } }
```

Clients send nothing but the text message `ping`, which gets `pong` (keep-alive for clients that
cannot send protocol pings). Any other message closes the socket with `1008`. Reconnect after a
close and compare `version`.

Close codes:

| Code   | Meaning                                                              |
| ------ | -------------------------------------------------------------------- |
| `1008` | the client sent something other than `ping`                          |
| `1013` | the room is full (500 public sockets, 100 organiser and helper ones) |
| `4401` | organiser socket: the session ended (logout, a new login, expiry)    |
| `4403` | helper socket: the link was revoked or replaced                      |
| `4404` | public socket: the tournament went back to draft                     |

Public sockets are open to any origin, because their data is public. Organiser and helper sockets
carry a session cookie or a helper token and must come from this site (`403 crossSite`
otherwise).

## Public snapshot

```ts
{
  apiVersion: "v1",
  version: number,            // grows by one with every change
  updatedAt: string,          // ISO time of the last change
  tournament: {
    slug, name, date,         // date "YYYY-MM-DD"
    venue: string | null,
    timezone: string,         // IANA, e.g. "Europe/Vienna"
    startAt: string,
    points: { win, draw, loss },
    tiebreakOrder: ("points" | "goalDifference" | "goalsFor" | "headToHead"
                    | "penalties" | "shootout" | "lots")[],
    lotsDrawn: boolean,       // the seed itself is never public
    sponsor: { name, logoUrl: string | null } | null,
    hideRanking: boolean,     // see "Hidden ranking" below
  },
  teams: { id, name, shortName: string | null }[],
  stages: { id, kind: "group" | "bracket", order, matchMinutes, pauseMinutes, fields,
            legs: 1 | 2 }[],
  groups: {
    id, stageId, name,
    placesFrom: number | null,     // rank r is final place placesFrom + r - 1
    entrants: Participant[],
    table: { complete: boolean, rows: Row[] },   // final results only
    liveTable: { rows: Row[] } | null,           // counts running matches, while one runs
    shootout: string[] | null,                   // tiebreak shoot-out after the group, best first
  }[],
  matches: {                     // sorted by scheduledAt, then number
    id, number, stageId,
    groupId: string | null,
    round, field, scheduledAt,
    status: "scheduled" | "live" | "final",
    home: Participant, away: Participant,
    score: { home, away } | null,
    penalties: { home, away } | null,
    needsPenalties: boolean,     // level knockout match, cannot finish without a shoot-out
    decides: { winner, loser } | null,   // final places this match decides
  }[],
  live: string[],     // match ids running now
  next: string[],     // next scheduled match ids, up to 8
  recent: string[],   // latest final match ids, newest first, up to 8
  finalRanking: {
    complete: boolean,
    rows: { place, teamId, shared: boolean,
            decidedBy: "match" | "group" | "groupRank", source: string }[],
  },
}

Participant =
  | { kind: "team", teamId: string }
  | { kind: "placeholder", label:
      | { key: "groupRank", rank, groupName }
      | { key: "matchWinner" | "matchLoser", matchNumber: number | null }
      | { key: "bestOfRank", rank, position }
      | { key: "unknownTeam" } }

Row = { rank, teamId, played, won, drawn, lost, goalsFor, goalsAgainst, goalDifference, points,
        tiedWith: string[], decidedBy: string | null, shared: boolean,
        needsDecider: "shootout" | "lots" | null, overrideReason: string | null }
```

The client formats placeholder labels per language (e.g. "1. Gruppe A", "Sieger Spiel 12").

**Hidden ranking.** With `tournament.hideRanking` (youth tournaments), every public snapshot (this
route, the WebSocket, the helper state and command answers) carries no ranking: `table.rows` is
`[]`, `liveTable` and `shootout` are `null`, and `finalRanking.rows` is `[]`. Results stay. The
admin snapshot keeps everything.

## Organisers

Organisers sign in with a passkey. The session cookie `__Host-turnierly_session` is HttpOnly,
Secure and SameSite=Lax and lasts 12 hours. Logout ends it on the server.

| Method | Path                  | Body                                        |
| ------ | --------------------- | ------------------------------------------- |
| GET    | `/setup`              | answers `{ open: boolean }`                 |
| POST   | `/setup/options`      | `{ token, displayName }`                    |
| POST   | `/setup/verify`       | `{ token, challengeId, orgName, response }` |
| POST   | `/auth/login/options` | `{}`                                        |
| POST   | `/auth/login/verify`  | `{ challengeId, response }`                 |
| POST   | `/auth/logout`        | `{}`                                        |
| GET    | `/auth/me`            |                                             |
| POST   | `/admin/invites`      | `{ role: "admin" \| "organiser" }` (admins) |
| POST   | `/invites/options`    | `{ token, displayName }`                    |
| POST   | `/invites/verify`     | `{ token, challengeId, response }`          |

`*/options` answer `{ challengeId, options }`. Pass `options` to `navigator.credentials.create()`
or `.get()` (for example with `@simplewebauthn/browser`) and send the JSON credential as
`response`. Challenges are single use and expire after 5 minutes.

**First admin:** setup is open while the secret `SETUP_TOKEN` is set and no admin exists. The
token is compared in constant time. After the first passkey, setup closes for good. Further
organisers come by invite: single use, 7 days. The invite is used in the same transaction that
stores the new user and passkey: a registration that cannot be stored (`409 passkeyExists`) leaves
the invite open.

Signing in ends a session the browser still holds. Logout ends the session and closes its
organiser sockets in every room.

### Tournaments

| Method | Path                                | Answer                                                               |
| ------ | ----------------------------------- | -------------------------------------------------------------------- |
| GET    | `/admin/tournaments`                | tournaments of the user's org                                        |
| POST   | `/admin/tournaments`                | create: `{ slug, name, date, venue?, settings }`                     |
| GET    | `/admin/tournaments/:slug/state`    | admin snapshot                                                       |
| POST   | `/admin/tournaments/:slug/commands` | run one command                                                      |
| GET    | `/admin/tournaments/:slug/audit`    | `{ entries }`, newest first; `?before=<seq>&limit=<n>` (at most 100) |
| GET    | `/admin/tournaments/:slug/ws`       | WebSocket with admin snapshots                                       |

The **admin snapshot** is the public snapshot plus `visibility`, `state` (the editable
`TournamentState` without the lot seed), `issues` (from `validateTournament`), `conflicts`
(schedule conflicts) and `helperLinks` (`{ id, label, createdAt, revokedAt }`).

Audit entries with a `before` or `after` value over 2000 characters show
`{ "truncated": true, "length": n }` in its place.

If the room cannot load its stored state (it is normalized and must pass the schema), the admin
snapshot is `{ "broken": true, "lastGood": <public snapshot>, "version", "visibility", "state",
"issues", "conflicts": [], "helperLinks" }` with an issue `storedStateInvalid`. The public routes
keep serving the last good snapshot. Result entry and the commands that write D1 answer
`409 stateInvalid` until an organiser command produces a valid state again.

### Commands

A command answer is

```json
{ "ok": true, "changed": true, "version": 8, "warnings": [], "data": null, "snapshot": {} }
```

`snapshot` is the new public snapshot. `changed: false` means the command changed nothing (no
new version). Organiser commands carry `expectedVersion`, the version the organiser saw. If the
tournament changed since, the answer is `409 versionConflict` with the current `version`. A
change that `validateTournament` reports as an error is refused with `422 invalidState` and
`issues`.

| type                    | fields                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `updateSettings`        | `settings` (points, tiebreakOrder, timezone, startAt)                                      |
| `setTeams`              | `teams`                                                                                    |
| `setStages`             | `stages`                                                                                   |
| `setGroups`             | `stageId`, `groups`; drops the stage's plan while nothing started                          |
| `setFollowUpGroups`     | `stageId`, `sourceStageId`, `ranks`, `names`, `placesFrom?`: groups fed by group ranks     |
| `clearStage`            | `stageId`: removes its groups and matches while none started                               |
| `updateDetails`         | `name`, `date`, `venue` (or null), `sponsor` (or null), `hideRanking`                      |
| `generateGroupSchedule` | `stageId`, `start?`                                                                        |
| `addBracket`            | `stageId`, `bracket`: `placement` / `semifinal` / `quarterfinal` with `groupIds`, `start?` |
| `reorderMatches`        | `stageId`, `order` (every match id of the stage), `start?`; answers `data.conflicts`       |
| `setRankOverride`       | `groupId`, `teamId`, `rank` (null removes), `reason`                                       |
| `setShootout`           | `groupId`, `teamIds` (best first, null removes)                                            |
| `drawLots`              | draws the lot seed once, from a cryptographic source                                       |
| `setVisibility`         | `visibility`: `draft` / `public`; the same value again changes nothing                     |
| `rotateHelperLink`      | `label`, `replaces?`; answers `data.token` and `data.linkId` once                          |
| `revokeHelperLink`      | `linkId`                                                                                   |

Result commands (organisers and helpers):

| type           | fields                                            | notes                                        |
| -------------- | ------------------------------------------------- | -------------------------------------------- |
| `startMatch`   | `matchId`                                         | both teams must be decided                   |
| `goal`         | `matchId`, `side`: home/away, `delta`: 1/-1       | no version: two helpers never lose a goal    |
| `setScore`     | `matchId`, `score`, `expectedVersion`             | correction, also after the end               |
| `setPenalties` | `matchId`, `penalties` or null, `expectedVersion` | only for a level score                       |
| `finishMatch`  | `matchId`                                         | a level knockout match needs penalties       |
| `undo`         | `matchId`, `entryVersion?`                        | reverts the latest result entry of the match |

**Undo** reverts the newest result entry of the match that no undo reverted yet. `entryVersion`
is the `version` the answer of that entry reported. If a later entry changed the match since, the
undo is refused with `409 undoStale`. A helper may undo only entries of its own link: when the
newest entry came from an organiser or another link, the answer is `409 notYourEntry`. The helper
page keeps the versions of its own entries per match and sends the newest with each undo.

A final result cannot change (`setScore`, `setPenalties`, `undo`) once a match that depends on it
has started: `409 dependentStarted`.

**Client ids.** Any command may carry `clientId` (8 to 64 letters, digits, `-` or `_`). The room
stores the ids of the commands it stored. A command with a known id is not run again; the answer
is `changed: false` with `data: { "duplicate": true }`. A refused command does not take its id.
The helper page uses this for its offline queue: a resend after a lost answer counts once.

## Helpers

A helper link is `/h/<token>`; the token is 128 random bits. It allows result commands for one
tournament, nothing else. The server stores only the SHA-256 hash of the token. A revoked or
unknown link answers `404 linkInvalid`.

| Method | Path                      |                                            |
| ------ | ------------------------- | ------------------------------------------ |
| GET    | `/helper/:token/state`    | public snapshot, also for a draft          |
| POST   | `/helper/:token/commands` | result commands only, else `403 forbidden` |
| GET    | `/helper/:token/ws`       | WebSocket with public snapshots            |
