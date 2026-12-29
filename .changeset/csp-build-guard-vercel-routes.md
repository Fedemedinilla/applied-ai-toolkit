---
'@fedemedinilla/csp-build-guard': minor
---

Three kinds of Vercel route no longer count as the policy of a page that Vercel serves without it. **A build that passed may fail after this update**, and each failure names a page and the header it misses.

- **The last slash of a `vercel.json` source counts.** `/blog` no longer covers `/blog/`, and `/blog/:path*` does not either. The guard asks for the form that `trailingSlash` leaves. With `trailingSlash` unset Vercel serves both, so both need the header: use `/(.*)`, `/blog(/?)`, or one rule for each form. A `trailingSlash` that is not a boolean is exit code 2.
- **Build Output routes are read as Vercel runs them.** For a page that is the routes before the first `handle` and those after `handle: hit`, for `GET`, up to the first match with no `continue` in each phase. A `has` or `missing` condition on any other route no longer stops the run.
- **A page outside `static/` and `functions/` means an ordinary build.** Before, a `config.json` with a version and a `static/` folder made the guard skip every other page.

Two rules that send the same value, each to its own form of a URL, now pass, since no request gets both.
