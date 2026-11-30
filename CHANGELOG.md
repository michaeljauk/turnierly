# Changelog

## [0.2.0](https://github.com/michaeljauk/turnierly/compare/turnierly-v0.1.0...turnierly-v0.2.0) (2026-11-30)


### Features

* **core:** add schedule, standings, brackets, final ranking and validation ([03e858a](https://github.com/michaeljauk/turnierly/commit/03e858a9f602cc8ad09cc02800744945ab2b8dac))
* **room:** add tournament room, v1 api, live updates, passkey login and helper links ([38599b0](https://github.com/michaeljauk/turnierly/commit/38599b0838070d36fc7d6ead2f995222c0597563))
* **ui:** add organiser wizard, helper entry, public plan, tv, print and embed ([9a7d4bf](https://github.com/michaeljauk/turnierly/commit/9a7d4bf055fa2677339c5ac90e4f0e4f8ca57d03))


### Bug fixes

* **core:** normalize stored states, report extra matches and undecided knockouts ([66656ce](https://github.com/michaeljauk/turnierly/commit/66656ced9a993331974e0d6763c89e68d86d02be))
* **core:** survive malformed stored states and cap tournament size ([2d6465a](https://github.com/michaeljauk/turnierly/commit/2d6465a6a7755b82c1744043758a05ac6b9294f2))
* **deps:** update hono to 4.13.17 for five security advisories ([c270532](https://github.com/michaeljauk/turnierly/commit/c2705325d7bad26aae2311f59ed42c046668da7f))
* **helper:** stop guessing undo targets after a discarded entry ([#7](https://github.com/michaeljauk/turnierly/issues/7)) ([2b4dd9b](https://github.com/michaeljauk/turnierly/commit/2b4dd9b478b85aef89b709992984a428b8557ceb))
* **security:** close sockets on logout, revoke and draft, scope undo, add csp ([61fdc40](https://github.com/michaeljauk/turnierly/commit/61fdc40eb1a0ab32db9c300cfe238dc36cc97dc5))
* **security:** close the ui review findings and make helper entries precise ([a5f0a14](https://github.com/michaeljauk/turnierly/commit/a5f0a14613c46343cad81d0da7f2af0d419205eb))
