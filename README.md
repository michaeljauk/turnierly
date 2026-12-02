# turnierwand

Formerly named turnierly.

Plan football tournaments: groups, placement matches, live results, a public plan and a TV view.
turnierwand runs in your own [Cloudflare](https://www.cloudflare.com/) account, on the free plan.

[!["Buy Me A Coffee"](https://www.buymeacoffee.com/assets/img/custom_images/orange_img.png)](https://buymeacoffee.com/michaeljauk)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

---

> **Status: early development.** Not ready for use. The version is below 1.0, and nothing here is
> stable yet.

## Why

Small clubs run tournaments with spreadsheets and paper. Parents ask for the next match, the
organiser enters results by hand, and the group table is wrong again. turnierwand keeps the plan, the
results and the tables in one place and shows them live. You host it yourself, so the data stays
with you.

## Planned features

- Group stage and placement or knockout matches
- Live result entry from a phone
- A public plan for players and parents
- A TV view for the clubhouse screen
- German and English interface
- Self-hosted on Cloudflare Workers Free

## Deploy

turnierwand runs in your own Cloudflare account on the Workers Free plan. You need Node.js 22 or
later, pnpm 10 and a Cloudflare account.

1. Clone this repository, then install and sign in to Cloudflare in its folder:

   ```sh
   pnpm install
   pnpm exec wrangler login
   ```

2. Create the database. The command prints a `database_id`:

   ```sh
   pnpm exec wrangler d1 create turnierwand
   ```

3. Copy `wrangler.jsonc` to `wrangler.local.jsonc` and put the real `database_id` into the copy.
   Git ignores `wrangler.local.jsonc`, so your id stays out of the repository. Keep the copy in
   the repository folder: its paths are relative.

   The copy needs the asset binding exactly as in `wrangler.jsonc`:
   `"assets": { "directory": "./public", "binding": "ASSETS" }`. The Worker serves CSS and
   JavaScript through it with a long cache. If you made your copy before this binding existed, add
   it: the deploy script stops with a message when it is missing.

4. Apply the migrations and deploy. Both steps use your copy:

   ```sh
   pnpm run deploy -- -c wrangler.local.jsonc
   ```

   This checks the config, runs `wrangler d1 migrations apply DB --remote -c wrangler.local.jsonc`,
   then `wrangler deploy -c wrangler.local.jsonc`. Run the same command after every update. The
   script also names the version of the CSS and JavaScript files (a hash of their content), so
   browsers keep them until they change. A plain `wrangler deploy` works too, but then browsers
   check the files on every page load and every page loads in full.

5. Set the secrets. `SESSION_SECRET` signs the login cookie and needs at least 32 random
   characters (for example from `openssl rand -base64 48`). `SETUP_TOKEN` is a one-time password
   for the first organiser account:

   ```sh
   pnpm exec wrangler secret put SESSION_SECRET -c wrangler.local.jsonc
   pnpm exec wrangler secret put SETUP_TOKEN -c wrangler.local.jsonc
   ```

6. Set the variable `PUBLIC_URL` to the address of your site, for example
   `https://turnierwand.<your-subdomain>.workers.dev` or your own domain. Passkeys are bound to this
   host, so set it before the first login and do not change it later. Set it in the Cloudflare
   dashboard (Workers & Pages > turnierwand > Settings > Variables and Secrets). Do not add it to
   `vars` in the config file: a deploy would then replace the value from the dashboard.

   Optional, in the same place: `THEME_PRIMARY` sets your club colour as hex (for example
   `#4169E1`). Buttons, links and markers take it; text in it is darkened where needed so it
   stays readable. Without it, actions are ink. Signal yellow stays reserved for live matches
   and scores in every theme. To preview a colour before you set it, add `?primary=4169E1` to
   the address of any page.

7. Open `<PUBLIC_URL>/setup`, enter the `SETUP_TOKEN` and register the passkey of the first
   organiser. Setup closes after that; you can delete `SETUP_TOKEN` with
   `pnpm exec wrangler secret delete SETUP_TOKEN -c wrangler.local.jsonc`.

## Sign-in with your organisation (optional)

Organisers sign in with passkeys. If your club already has an identity provider (Microsoft Entra
ID, Google Workspace, Keycloak or another OpenID Connect provider), organisers can also sign in
with that account. Without the settings below, turnierwand offers passkeys only.

| Setting                | Kind     | Content                                                                      |
| ---------------------- | -------- | ---------------------------------------------------------------------------- |
| `OIDC_ISSUER`          | variable | Issuer URL, https, without `/.well-known/openid-configuration`               |
| `OIDC_CLIENT_ID`       | variable | Client id of the app registration                                            |
| `OIDC_CLIENT_SECRET`   | secret   | Client secret of the app registration                                        |
| `OIDC_LABEL`           | variable | Optional. Button text, default "Mit Organisation anmelden"                   |
| `OIDC_ALLOWED_DOMAINS` | variable | Optional. Comma-separated email domains, for example `example.org`           |
| `OIDC_ALLOWED_GROUPS`  | variable | Optional. Comma-separated group ids; a sign-in needs one of them in `groups` |
| `OIDC_EXTRA_SCOPES`    | variable | Optional. Scopes in addition to `openid profile email`                       |
| `OIDC_PROMPT`          | variable | Optional. `prompt` for fresh sign-ins, default `select_account`              |

The feature is on when the first three are set. Set them in the dashboard like `PUBLIC_URL`, and
the secret with `pnpm exec wrangler secret put OIDC_CLIENT_SECRET -c wrangler.local.jsonc`.

At the provider, register a web application with the redirect URI
`<PUBLIC_URL>/auth/oidc/callback` and the scopes `openid profile email`. turnierwand uses the
authorization code flow with PKCE and sends the client secret with HTTP Basic authentication
(`client_secret_post` if the provider offers only that).

How accounts get access:

- The setup token stays the only way to create the first admin.
- A new organiser needs an invite. On the invite page, "Mit Organisation anmelden" links the
  account to the new user; the invite decides the role.
- A signed-in organiser can link the account on the account page (`/admin/account`). Linking,
  confirming a link, removing a linked account and adding a passkey need a real authentication
  in the last 10 minutes: a passkey sign-in, or a sign-in at the provider with a fresh
  `auth_time`. A silent sign-in through a provider session the browser still holds does not
  count. After the provider, turnierwand shows which account came back and links it only when
  the organiser confirms. The page shows only a verified address; otherwise "Adresse nicht
  bestätigt" and the start of the account's subject.
- Invites, links and "sign in again" are fresh sign-ins: the provider gets `max_age=0`, which
  asks it to authenticate the user again and makes `auth_time` required in the ID token (OIDC
  Core 3.1.2.1). turnierwand accepts the sign-in only if `auth_time` lies after the start of
  this sign-in and in the last 5 minutes. The provider also gets `prompt` from `OIDC_PROMPT`
  (default `select_account`; allowed: `login`, `consent`, `select_account`; Google does not
  accept `login`). A provider that sends no `auth_time` cannot be used for invites and links.
  If invites, links or "sign in again" end in `notFresh` although the user signed in, the
  provider ignores `max_age=0`: set `OIDC_PROMPT` to `login select_account` (not for Google,
  which refuses `login`).
- turnierwand recognises an account by issuer and subject (`iss` and `sub`), never by its email
  address. A user keeps at least one sign-in method that works now: a passkey or an account of
  the configured issuer.
- On the account page, a signed-in organiser can also add a passkey (also a recent sign-in),
  unless `OIDC_ALLOWED_GROUPS` governs the account (below). Without that setting, organisers who
  joined with their organisation account should add one as a fallback.
- Starting an invite or a link needs a browser that sends Fetch Metadata (Chrome or Edge 76,
  Firefox 90, Safari 16.4 or later). Older browsers are refused.
- With `OIDC_ALLOWED_DOMAINS`, a sign-in also needs a verified `email` claim, or for Entra ID an
  `upn` claim, in one of the domains. For Google, it also needs the `hd` claim (Google Workspace)
  of one of the domains.
- `OIDC_ALLOWED_DOMAINS` is a second check, not the boundary of your organisation. With a
  consumer provider, anyone can create an account with a verified address of your domain.
  Restrict access at the provider, for example with "Assignment required" in Entra ID, and keep
  invites as the way in.
- With `OIDC_ALLOWED_GROUPS`, every sign-in, invite and link needs a `groups` claim in the ID
  token that names one of the groups. Use it when the provider cannot restrict the app to a
  group itself (in Entra ID, "Assignment required" with a group needs Entra ID P1 or P2). A
  missing `groups` claim is refused. Unset or exactly `""` means no group check; any other value
  that names no group id (for example `"   "` or `" , "`) turns the gate on, refuses every
  sign-in with the organisation and logs a warning.
- While `OIDC_ALLOWED_GROUPS` is set, the group governs every organiser (not admin) with a
  linked account of any issuer, also one that is no longer configured. Such an organiser signs
  in only through the provider: a passkey does not sign in, no passkey can be added, and a linked
  account can be removed only while another one of the configured issuer stays. Removing the
  person from the group ends their organiser access at their next sign-in, and at the latest
  when their running sessions end: each session lasts 12 hours from its sign-in. Helper links
  the person created stay valid until they are revoked; revoke them on the tournament page when
  the person leaves.
- While `OIDC_ALLOWED_GROUPS` is set, an invite for any role other than admin is accepted only
  through the provider: the invite page shows only the organisation sign-in, and accepting it
  with a passkey is refused. Admin invites keep both ways in.
- The group does not govern admins. Admins keep their passkeys as the way in when the provider
  fails; removing an admin from the group ends only their sign-in through the provider.
  turnierwand has no way to remove a user or change a role yet, so offboarding an admin needs a
  change in the database. Organisers who joined with a passkey before the group setting was set
  have no linked account, and the group does not govern them.
- The gate needs a working OIDC configuration. If `OIDC_ISSUER`, `OIDC_CLIENT_ID` or
  `OIDC_CLIENT_SECRET` is missing or invalid, sign-in with the organisation is off and the gate
  with it: organisers with a passkey from before the group setting sign in with it again, and
  organiser invites accept a passkey. Organisers who join with a passkey in that time stay
  outside the gate after the fix; check the invites accepted while OIDC was broken.

Recovery: if an organiser cannot sign in any more (lost passkey, provider changed or switched
off), an admin sends a new invite. The new user replaces the old one; tournaments belong to the
club, not to a user. A linked account counts as a working method while its issuer is the
configured one, even if a narrower `OIDC_ALLOWED_DOMAINS` or `OIDC_ALLOWED_GROUPS` now refuses
it; admins keep a passkey.

Microsoft Entra ID: use the tenant-specific issuer
`https://login.microsoftonline.com/<tenant id>/v2.0` (lowercase tenant id). `common`,
`organizations` and `consumers` are refused. turnierwand checks that the `tid` claim names your
tenant. Add the optional ID token claim `auth_time` in the app registration (Token
configuration), else invites and links fail. For `OIDC_ALLOWED_DOMAINS`, add `upn` as well.
For `OIDC_ALLOWED_GROUPS`, set "Groups claim" to security groups in Token configuration (the
manifest setting `groupMembershipClaims: SecurityGroup`); the token then carries group object
ids. An account in more than 200 groups gets no `groups` claim (group overage, the token names
`_claim_names.groups` instead); turnierwand refuses it with its own message. A small club stays
far below that limit; if an organiser hits it, remove the account from groups it does not need.
The subject is different for each app registration. If you replace the registration or change
the issuer while `OIDC_ALLOWED_GROUPS` is set, organisers cannot sign in to link their accounts
again: send each one a new invite. Client secrets expire; note the date and keep one admin with a passkey.

## Development

Requirements: Node.js 22 or later, pnpm 10.

```sh
pnpm install
pnpm db:migrate:local
pnpm dev
pnpm check
```

## Fonts

The pages use self-hosted fonts in `public/fonts/`, under the SIL Open Font License 1.1: Barlow
(`public/fonts/OFL-barlow.txt`) and Barlow Condensed (`public/fonts/OFL-barlow-condensed.txt`).
The licence files are served with the fonts.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security problems: [SECURITY.md](SECURITY.md).

## Support

Built by [Michael Jauk](https://github.com/michaeljauk). If this saves you time, consider
[buying me a coffee](https://buymeacoffee.com/michaeljauk).

## License

[AGPL-3.0](./LICENSE) © Michael Jauk
