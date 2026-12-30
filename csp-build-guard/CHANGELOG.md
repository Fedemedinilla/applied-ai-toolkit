# @fedemedinilla/csp-build-guard

## 0.2.0

### Minor Changes

- 3a96d8f: Three kinds of Vercel route no longer count as the policy of a page that Vercel serves without it. **A build that passed may fail after this update**, and each failure names a page and the header it misses.
  
  - **The last slash of a `vercel.json` source counts.** `/blog` no longer covers `/blog/`, and `/blog/:path*` does not either. The guard asks for the form that `trailingSlash` leaves. With `trailingSlash` unset Vercel serves both, so both need the header: use `/(.*)`, `/blog(/?)`, or one rule for each form. A `trailingSlash` that is not a boolean is exit code 2.
  - **Build Output routes are read as Vercel runs them.** For a page that is the routes before the first `handle` and those after `handle: hit`, for `GET`, up to the first match with no `continue` in each phase. A `has` or `missing` condition on any other route no longer stops the run.
  - **A page outside `static/` and `functions/` means an ordinary build.** Before, a `config.json` with a version and a `static/` folder made the guard skip every other page.
  
  Two rules that send the same value, each to its own form of a URL, now pass, since no request gets both.

## 0.1.3

### Patch Changes

- d4a7582: Security fixes from the audit of 2026-12-22. The guard can now fail a build that it used to pass, so expect new findings if one of these cases is in yours:
  
  - Pages are cut into tags where the browser cuts them. Before, markup such as `<!-->`, `</title x>` or `<!x ...>` could hide a script that runs before the `<meta>` policy, or make a `<meta>` policy that the browser never applies count as delivered.
  - Text before the `<meta>` policy, even one letter, ends the head, so the policy after it does not count: the browser ignores it.
  - A `<meta>` policy after a `<template>` that holds `<col>`, `<svg>`, `<math>` or `<select>` does not count, since the guard cannot tell where the browser closes that template. Move the policy before it.
  - An index page needs its headers at its folder URL. A rule for `/index.html` alone no longer covers `/`. Give the rule a pattern that matches the folder, such as `/(.*)` in `vercel.json` or `/*` in `_headers`.
  - `'unsafe-inline'` fails in any case, such as `'UNSAFE-INLINE'`.
  - A file name that is not UTF-8 ends the run with exit code 2, since that file was left out of the secrets search without a word. Rename the file.
  
  The text, JSON and SARIF reports write `<NAME>` in place of a leaked value when another check quotes the URL, the policy or the path that holds it. A value with semicolons, commas or spaces is replaced piece by piece too. If a build of yours failed the secrets check, look for the value in old job logs and SARIF files, and replace it if it is there. The text report also writes control characters as `\uXXXX`, so text from a page cannot start a line that a CI runner reads as a command. All three break up `##[`, which GitHub Actions reads anywhere in a line; the JSON and the SARIF still parse to the same text.
  
  Pages with tags that never close, and scripts with a long comment after `export` or `import`, are read in linear time.

## 0.1.2

### Patch Changes

- 9108274: README corrections from the audit of 2026-12-13, with no code change. The sample output over the Caja build is now a dated run of 2026-12-13. Its secrets check searched 14 files, not 11, and its heaviest page is 19.5 kB gzip and 17.8 kB brotli, not 18.6 and 16.9. The test count is dated too, 175 tests in 9 files where it said 172, and the table of tests names the case of a lookbehind `files` list that matches no browser file.

## 0.1.1

### Patch Changes

- f547585: First release built and published from CI, with npm provenance. No code change.
