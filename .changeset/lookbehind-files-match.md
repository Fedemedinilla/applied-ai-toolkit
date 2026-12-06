---
"@fedemedinilla/csp-build-guard": patch
---

A `lookbehind.files` list from the config that matches no file now fails the `lookbehind` check, as a `js-budget` glob that matches no page already did. Before, a typo such as `_astro/*.js` for a nested build scanned nothing and passed. The default globs, `**/*.js` and `**/*.mjs`, may still match nothing. An empty `files` list is now a config error.
