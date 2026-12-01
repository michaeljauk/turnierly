// Module boundaries for `pnpm boundaries`. Dependencies point downwards only:
//
//   src/index.tsx            Worker entry, wires everything
//   src/routes/              HTTP handlers
//   src/pages/               server-rendered HTML
//   src/http.ts, top-level   shared request plumbing
//   src/tournament-room.ts   the Durable Object
//   src/room/                commands and snapshots of one tournament
//   src/core/, src/auth/     tournament logic and credentials, no I/O framework
//   src/i18n/                message catalogs
//
// public/js/ holds the browser modules. The browser loads them without a bundler, so they
// share no code with src/ in either direction.

/** Matches every file under src/ except the listed directories. */
const srcOutside = (...directories) => `^src/(?!${directories.join("|")})`;

/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: [
    {
      name: "no-circular",
      comment: "A cycle, also through type-only imports, couples modules that must change alone.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "no-orphans",
      comment: "A module that nothing imports and that imports nothing is dead code.",
      severity: "error",
      from: { orphan: true, pathNot: "\\.d\\.ts$" },
      to: {},
    },
    {
      name: "not-to-unresolvable",
      comment: "An import that does not resolve hides an edge from every other rule.",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "core-is-pure",
      comment: "Tournament logic depends on nothing but itself and the message types.",
      severity: "error",
      from: { path: "^src/core/" },
      to: { path: srcOutside("core/", "i18n/") },
    },
    {
      name: "i18n-is-a-leaf",
      comment: "Message catalogs import no application code.",
      severity: "error",
      from: { path: "^src/i18n/" },
      to: { path: srcOutside("i18n/") },
    },
    {
      name: "auth-is-a-leaf",
      comment: "Credential code knows no routes, pages, rooms or tournament logic.",
      severity: "error",
      from: { path: "^src/auth/" },
      to: { path: srcOutside("auth/") },
    },
    {
      name: "room-only-uses-core",
      comment: "Room commands and snapshots build on the tournament logic only.",
      severity: "error",
      from: { path: "^src/room/" },
      to: { path: srcOutside("room/", "core/", "i18n/") },
    },
    {
      name: "durable-object-below-http",
      comment: "The Durable Object does not know the HTTP layer that calls it.",
      severity: "error",
      from: { path: "^src/tournament-room\\.ts$" },
      to: { path: "^src/(routes/|pages/|http\\.ts$|index\\.tsx$)" },
    },
    {
      name: "http-below-routes-and-pages",
      comment: "Shared request plumbing does not reach up into handlers or HTML.",
      severity: "error",
      from: { path: "^src/http\\.ts$" },
      to: { path: "^src/(routes/|pages/|index\\.tsx$)" },
    },
    {
      name: "pages-below-routes",
      comment: "Pages render HTML from data. They do not call handlers or tournament state.",
      severity: "error",
      from: { path: "^src/pages/" },
      to: { path: "^src/(routes/|room/|core/|auth/|tournament-room\\.ts$|index\\.tsx$)" },
    },
    {
      name: "routes-reach-rooms-through-the-stub",
      comment: "Handlers talk to tournament state through the Durable Object stub only.",
      severity: "error",
      from: { path: "^src/routes/" },
      to: { path: "^src/(room/|core/|tournament-room\\.ts$|index\\.tsx$)" },
    },
    {
      name: "server-not-to-browser",
      comment: "Worker code does not import browser modules.",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^public/" },
    },
    {
      name: "browser-imports-browser-only",
      comment: "Browser modules load without a bundler: no server code, no npm packages.",
      severity: "error",
      from: { path: "^public/js/" },
      to: { pathNot: "^public/js/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    builtInModules: { add: ["cloudflare:workers"] },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "workerd", "worker", "browser", "default"],
    },
  },
};
