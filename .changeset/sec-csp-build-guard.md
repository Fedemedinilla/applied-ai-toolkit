---
'@fedemedinilla/csp-build-guard': patch
---

Security fixes from the audit of 2026-12-22. The guard can now fail a build that it used to pass, so expect new findings if one of these cases is in yours:

- Pages are cut into tags where the browser cuts them. Before, markup such as `<!-->`, `</title x>` or `<!x ...>` could hide a script that runs before the `<meta>` policy, or make a `<meta>` policy that the browser never applies count as delivered.
- Text before the `<meta>` policy, even one letter, ends the head, so the policy after it does not count: the browser ignores it.
- A `<meta>` policy after a `<template>` that holds `<col>`, `<svg>`, `<math>` or `<select>` does not count, since the guard cannot tell where the browser closes that template. Move the policy before it.
- An index page needs its headers at its folder URL. A rule for `/index.html` alone no longer covers `/`. Give the rule a pattern that matches the folder, such as `/(.*)` in `vercel.json` or `/*` in `_headers`.
- `'unsafe-inline'` fails in any case, such as `'UNSAFE-INLINE'`.
- A file name that is not UTF-8 ends the run with exit code 2, since that file was left out of the secrets search without a word. Rename the file.

The text, JSON and SARIF reports write `<NAME>` in place of a leaked value when another check quotes the URL, the policy or the path that holds it. A value with semicolons, commas or spaces is replaced piece by piece too. If a build of yours failed the secrets check, look for the value in old job logs and SARIF files, and replace it if it is there. The text report also writes control characters as `\uXXXX`, so text from a page cannot start a line that a CI runner reads as a command. All three break up `##[`, which GitHub Actions reads anywhere in a line; the JSON and the SARIF still parse to the same text.

Pages with tags that never close, and scripts with a long comment after `export` or `import`, are read in linear time.
