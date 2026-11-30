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

4. Apply the migrations and deploy. Both steps use your copy:

   ```sh
   pnpm run deploy -- -c wrangler.local.jsonc
   ```

   This runs `wrangler d1 migrations apply DB --remote -c wrangler.local.jsonc`, then
   `wrangler deploy -c wrangler.local.jsonc`. Run the same command after every update.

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

| Setting                | Kind     | Content                                                            |
| ---------------------- | -------- | ------------------------------------------------------------------ |
| `OIDC_ISSUER`          | variable | Issuer URL, https, without `/.well-known/openid-configuration`     |
| `OIDC_CLIENT_ID`       | variable | Client id of the app registration                                  |
| `OIDC_CLIENT_SECRET`   | secret   | Client secret of the app registration                              |
| `OIDC_LABEL`           | variable | Optional. Button text, default "Mit Organisation anmelden"         |
| `OIDC_ALLOWED_DOMAINS` | variable | Optional. Comma-separated email domains, for example `example.org` |
| `OIDC_EXTRA_SCOPES`    | variable | Optional. Scopes in addition to `openid profile email`             |
| `OIDC_PROMPT`          | variable | Optional. `prompt` for invites and links, default `select_account` |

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
- A signed-in organiser can link the account on the account page (`/admin/account`). Linking
  needs a sign-in from the last 10 minutes. After the provider, turnierwand shows which account
  came back and links it only when the organiser confirms.
- For invites and links, the provider gets `prompt=select_account` (change it with
  `OIDC_PROMPT`: `login`, `consent` or `select_account`), so nobody binds the account that
  happens to be signed in on a shared computer.
- turnierwand recognises an account by issuer and subject (`iss` and `sub`), never by its email
  address. A user keeps at least one sign-in method that works now: a passkey or an account of
  the configured issuer.
- On the account page, a signed-in organiser can also add a passkey (also a recent sign-in).
  Organisers who joined with their organisation account should add one as a fallback.
- With `OIDC_ALLOWED_DOMAINS`, a sign-in also needs a verified `email` claim, or for Entra ID an
  `upn` claim, in one of the domains. For Google, it also needs the `hd` claim (Google Workspace)
  of one of the domains.
- `OIDC_ALLOWED_DOMAINS` is a second check, not the boundary of your organisation. With a
  consumer provider, anyone can create an account with a verified address of your domain.
  Restrict access at the provider, for example with "Assignment required" in Entra ID, and keep
  invites as the way in.

Recovery: if an organiser cannot sign in any more (lost passkey, provider changed or switched
off), an admin sends a new invite. The new user replaces the old one; tournaments belong to the
club, not to a user.

Microsoft Entra ID: use the tenant-specific issuer
`https://login.microsoftonline.com/<tenant id>/v2.0` (lowercase tenant id). `common`,
`organizations` and `consumers` are refused. turnierwand checks that the `tid` claim names your
tenant. For `OIDC_ALLOWED_DOMAINS`, add the optional ID token claim `upn` in the app registration.
The subject is different for each app registration: if you replace the registration, organisers
link their accounts again. Client secrets expire; note the date and keep one admin with a passkey.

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
