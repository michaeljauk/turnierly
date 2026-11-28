# turnierly

Plan football tournaments: groups, placement matches, live results, a public plan and a TV view.
turnierly runs in your own [Cloudflare](https://www.cloudflare.com/) account, on the free plan.

[!["Buy Me A Coffee"](https://www.buymeacoffee.com/assets/img/custom_images/orange_img.png)](https://buymeacoffee.com/michaeljauk)

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

---

> **Status: early development.** Not ready for use. The version is below 1.0, and nothing here is
> stable yet.

## Why

Small clubs run tournaments with spreadsheets and paper. Parents ask for the next match, the
organiser enters results by hand, and the group table is wrong again. turnierly keeps the plan, the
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

To be written. The first release will explain the deploy to your own Cloudflare account.

## Development

Requirements: Node.js 22 or later, pnpm 10.

```sh
pnpm install
pnpm db:migrate:local
pnpm dev
pnpm check
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security problems: [SECURITY.md](SECURITY.md).

## Support

Built by [Michael Jauk](https://github.com/michaeljauk). If this saves you time, consider
[buying me a coffee](https://buymeacoffee.com/michaeljauk).

## License

[AGPL-3.0](./LICENSE) © Michael Jauk
