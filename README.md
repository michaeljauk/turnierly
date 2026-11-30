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
   `#4169E1`). `UI_DIRECTION` picks the brand direction of the pages: `a`, `b` (default) or `c`.
   To preview a direction or a colour before you set it, add `?direction=a` or `?primary=4169E1`
   to the address of any page.

7. Open `<PUBLIC_URL>/setup`, enter the `SETUP_TOKEN` and register the passkey of the first
   organiser. Setup closes after that; you can delete `SETUP_TOKEN` with
   `pnpm exec wrangler secret delete SETUP_TOKEN -c wrangler.local.jsonc`.

## Development

Requirements: Node.js 22 or later, pnpm 10.

```sh
pnpm install
pnpm db:migrate:local
pnpm dev
pnpm check
```

## Fonts

The pages use self-hosted fonts in `public/fonts/`, under the SIL Open Font License 1.1:
Atkinson Hyperlegible Next (`public/fonts/OFL-atkinson-hyperlegible-next.txt`), Barlow
(`public/fonts/OFL-barlow.txt`), Barlow Condensed (`public/fonts/OFL-barlow-condensed.txt`) and
Archivo (`public/fonts/OFL-archivo.txt`).
The licence files are served with the fonts. A page loads only the fonts of its brand direction.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security problems: [SECURITY.md](SECURITY.md).

## Support

Built by [Michael Jauk](https://github.com/michaeljauk). If this saves you time, consider
[buying me a coffee](https://buymeacoffee.com/michaeljauk).

## License

[AGPL-3.0](./LICENSE) © Michael Jauk
