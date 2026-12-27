# Applied AI Toolkit

[![CI](https://github.com/Fedemedinilla/applied-ai-toolkit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Fedemedinilla/applied-ai-toolkit/actions/workflows/ci.yml)
[![Pages](https://github.com/Fedemedinilla/applied-ai-toolkit/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/Fedemedinilla/applied-ai-toolkit/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/github/license/Fedemedinilla/applied-ai-toolkit)](LICENSE)

Hi, I'm Federico Medinilla, a software developer in Buenos Aires, Argentina. I spent six years building websites and front ends. Since 2024 I have worked independently. I build AI assistants, n8n automations and web apps for schools, shops and small businesses. My site is https://federicomedinilla.com.

This repository is the toolbox behind that work. When a client project needed something I knew I would need again, I pulled it out, wrote tests for it and put it here. You will find the code that keeps Claude API spending under a cap and the runner I use to measure a prompt change before it ships. Next to them are the security checks I run on the sites I build, and nine small apps that show the pieces working together. It is open source under the [MIT license](LICENSE), so you can download any part and use it in your own projects.

- **Try it in your browser:** [live demos](https://fedemedinilla.github.io/applied-ai-toolkit/). Five apps, no account, and nothing you type leaves your device.
- **Read the docs** on the [documentation site](https://fedemedinilla.github.io/applied-ai-toolkit/docs/), which has one page per folder, generated from the READMEs.
- **See my client work:** [federicomedinilla.com](https://federicomedinilla.com) has my portfolio and case studies, [what I automate and what it costs](https://federicomedinilla.com/services/), and [How I build](https://federicomedinilla.com/how-i-build/), which links each technique to its folder here.
- **Get in touch:** [LinkedIn](https://www.linkedin.com/in/federico-medinilla), or the contact form on [federicomedinilla.com](https://federicomedinilla.com). For a technical question, the form at the end of [How I build](https://federicomedinilla.com/how-i-build/#contacto) arrives with that subject. I also take work inside teams and for agencies.
- **Check the security model:** [SECURITY.md](SECURITY.md#threat-model) maps each threat to the folder that mitigates it and the test that shows it.

## Measured results

These are three measurements on the real model. Each link opens the full account, with the sample, the date and the cost. The first ran on my site's demos and not in this repository, and its numbers are copied from my project notes. The rewriter's cases are fictional.

| Result | Sample | Cost |
|---|---|---|
| The brand voice writer of my site's demos invented a fact in 3% of its pieces with the prompt that shipped, against 47% with the old prompt | 180 pieces in round 2, from 10 situations built to provoke invention ([evals case study](evals/CASE-STUDY.md#measure-before-changing-anything)) | About US$5 for the whole experiment |
| The rewriter with its checks had 0 hard failures, an edit that added or lost a fact, against 10 for one call to the same model with no checks | 111 emails, follow-ups and WhatsApp messages ([prose-rewriter, 2026-12-01](prose-rewriter/README.md#redaccion-on-111-cases-2026-12-01)) | US$34.20 for the run of three variants |
| An instruction to a model hidden in the text or the CV was gone from 36 of 36 rewrites | 12 traps, 6 in the text and 6 in the CV, with each of three variants ([prose-rewriter, 2026-12-02](prose-rewriter/README.md#instructions-to-a-model-in-the-text-2026-12-02)) | US$3.76 and US$3.66 for two batches |

The same accounts say what the runs did not settle. On cohesion the rewriter with its checks scored 5.4 points below the call with no checks, so that gate still fails ([prose-rewriter, 2026-12-01](prose-rewriter/README.md#redaccion-on-111-cases-2026-12-01)). `test/docs/measured.test.ts` fails when a figure in this section is missing from the account it links.

## Client work

These are production projects I built for clients and for my own sites. Their repositories are private; each line links the public case study and names the folder here that shows the same engineering. The figures come from the case studies, where each one is told in full. For clients who read Spanish, [Cómo construyo](https://federicomedinilla.com/es/como-construyo/) explains the same techniques on my site.

- **B2B wholesale ordering app for Teia Bakery** ([case study](https://federicomedinilla.com/work/b2b-wholesale-ordering-app/)). Forty shops order from their phone in about ten seconds, and the delivery note files itself ([the result](https://federicomedinilla.com/work/b2b-wholesale-ordering-app/#b-resultado)). The same engineering is in [`idempotent-orders/`](idempotent-orders/) and [`pdf-receipt/`](pdf-receipt/).
- **Bayard Writer for Colegio Bayard** ([case study](https://federicomedinilla.com/work/ai-writing-assistant-school/)). A family announcement used to take close to an hour to write, and now takes under five minutes ([the result](https://federicomedinilla.com/work/ai-writing-assistant-school/#b-resultado)). The same engineering is in [`apps/writer/`](apps/writer/). The eval method in [`evals/`](evals/) comes from my own site's demos, not from this project.
- **A multi-tenant chatbot platform and the assistant that runs on it.** The same engineering is in [`apps/chat-widget/`](apps/chat-widget/), [`gateway/`](gateway/) and [`safe-markdown/`](safe-markdown/).
- **[federicomedinilla.com](https://federicomedinilla.com)**, my own site. The same engineering is in [`csp-build-guard/`](csp-build-guard/), [`safe-contact-form/`](safe-contact-form/) and [`grounded-assistant/`](grounded-assistant/).

### The demos on federicomedinilla.com

The demos on my site run their own code and import nothing from this repository. Where a folder here does the same job, it is the same pattern, reimplemented:

| Demo on the site | Folder here | What they share |
|---|---|---|
| [Smart assistant](https://federicomedinilla.com/demos/#assistant) | [`grounded-assistant/`](grounded-assistant/), extracted from this demo | The same pattern, reimplemented: the model proposes a booking and code decides whether it can happen |
| [Brand voice writer](https://federicomedinilla.com/demos/#writer) | [`apps/writer/`](apps/writer/) and [`evals/CASE-STUDY.md`](evals/CASE-STUDY.md) | The same pattern, reimplemented. The case study measured a prompt change on this demo |
| [Registro de ingresos y pagos](https://federicomedinilla.com/es/demos/#registro), in Spanish | [`amount-parser/`](amount-parser/) and [`apps/caja/`](apps/caja/) | The same pattern, reimplemented: a deterministic parser reads the amount and asks when it has two readings |

The site's shop demo has no folder here.

## How this repository is organized

The parts put an LLM into an application under a spending cap and measure a prompt change on the real model before it ships. They check what the model writes before a visitor sees it, and they harden the sites and databases around it. Each library folder has its own README and tests, and uses another folder only through its public entry (`content-forge` uses `gateway`, and `prose-rewriter` uses `slop-lint`, `gateway`, `evals` and `style-refs`). Each app under `apps/` uses libraries only through their public entry. Every folder's README gives the design decisions with the reason for each, and its tests run offline with no API key. CI runs them on every push to `main` and every pull request, except wp-hardening's PHP tests, which run only when `wp-hardening/` or the CI files change.

## Where to start

- **Two minutes.** Open the [Caja live demo](https://fedemedinilla.github.io/applied-ai-toolkit/caja/) and type "vendí 5 tortas a 8000", then read [evals/CASE-STUDY.md](evals/CASE-STUDY.md), one prompt change measured on the real model before it shipped.
- **Ten minutes.** Read [gateway/README.md](gateway/README.md), the only code here allowed to call the Claude API, and then [apps/chat-widget/](apps/chat-widget/), a multi-tenant chat backend that calls it ([server/widget-api.ts](apps/chat-widget/server/widget-api.ts)).

## Live demos

The apps that work as static files are published on GitHub Pages at <https://fedemedinilla.github.io/applied-ai-toolkit/>, built and deployed by [.github/workflows/pages.yml](.github/workflows/pages.yml). It runs on a push to `main` that changes an app, a library one imports, or the docs. Nothing typed in them leaves the device.

| Demo | Try this |
|---|---|
| [Caja](https://fedemedinilla.github.io/applied-ai-toolkit/caja/) | Type a sale in Spanish and answer its question when the amount has two readings. On Pages the optional model mode stays hidden, because it needs the app's server. |
| [Receipt](https://fedemedinilla.github.io/applied-ai-toolkit/receipt/) | Load the order with emoji and right-to-left names and download its PDF. |
| [Replay Lab](https://fedemedinilla.github.io/applied-ai-toolkit/replay-lab/) | Export a run, change one value in the file, and import it to see both hashes fail. |
| [Site checklist](https://fedemedinilla.github.io/applied-ai-toolkit/checklist/) | Mark a check Fails, then try to mark it Fixed before acknowledging the pre-change list. |
| [Rewriter](https://fedemedinilla.github.io/applied-ai-toolkit/rewriter/) | Pick a recorded rewrite of an invented cover letter, revert one change and watch your words come back. On Pages it makes no model call; rewriting your own text needs its local server. |

The chat widget, the writer, the salon assistant and push-lab need their own server, so they are not published; each README says how to run it. GitHub Pages cannot send response headers, so each published app carries its Content-Security-Policy in a `<meta>` tag that its build writes ([`apps/meta-csp.ts`](apps/meta-csp.ts)), and `csp-build-guard` checks that tag in CI. To publish from a fork, enable Pages once in the repository: Settings > Pages > Source: GitHub Actions.

## Apps

Each app builds with `npm run build:<app>` into `dist/apps/<app>/`. Caja, Receipt, the writer, the chat widget, push-lab and the salon assistant have Spanish interfaces; Replay Lab and the site checklist are in English.

| App | What you can try | Builds on | Test |
|---|---|---|---|
| [`apps/caja/`](apps/caja/) | Type "vendí 5 tortas a 8000" into an offline cash book and answer its question: price each or total. An optional model mode adds the kind, category and date; the amount still comes from the parser. | `amount-parser`, `gateway` | `npx vitest run apps/caja` |
| [`apps/receipt/`](apps/receipt/) | Edit an order, load the sample with emoji and right-to-left names, and download its PDF. Built in the tab, with no server. | `pdf-receipt` | `npx vitest run apps/receipt` |
| [`apps/replay-lab/`](apps/replay-lab/) | Play a seed, export the run, edit and re-import it to see the hash fail, or run 1,000 runs in a worker with a histogram. Offline. | `deterministic-sim` | `npx vitest run apps/replay-lab` |
| [`apps/checklist/`](apps/checklist/) | Pick a platform, mark a check Fails then Fixed (refused until the pre-change list is acknowledged), load site-check's example run (save it first): a `run.json`, or a [`datos.json`](https://raw.githubusercontent.com/Fedemedinilla/applied-ai-toolkit/main/site-check/examples/datos.json) of its earlier versions, and export the before and after report. | none (its tests read site-check's published example run) | `npx vitest run apps/checklist` |
| [`apps/rewriter/`](apps/rewriter/) | Paste a text and your CV, get prose-rewriter's result in three panels (findings, changes you can revert one by one, facts and flags). Needs a key and its local server; on Pages it shows recorded rewrites of fictional cases. | `gateway`, `prose-rewriter`, `style-refs` | `npx vitest run apps/rewriter` |
| [`apps/writer/`](apps/writer/) | Pick a role and a category at a fictional school, describe a message, and get titles and a draft with the missing facts marked `[COMPLETAR: ...]`. Needs a key for the drafts. | `gateway`, `evals` | `npx vitest run apps/writer` |
| [`apps/chat-widget/`](apps/chat-widget/) | Paste one script tag into a page and chat with a demo tenant, then edit what it knows in the owner panel. Many businesses, one deploy. Needs a key for replies; run `node apps/chat-widget/server/serve.ts` after the build. | `gateway` | `npx vitest run apps/chat-widget` |
| [`apps/salon-assistant/`](apps/salon-assistant/) | Ask a fictional salon for an appointment and get a booking card whose price, time and stylist come from its tables, never from the model. Needs a key for replies. | `gateway`, `grounded-assistant`, `safe-markdown` | `npx vitest run apps/salon-assistant` |
| [`apps/push-lab/`](apps/push-lab/) | Install it on a phone, iPhone included, and check that a push lands in Notification Center and sets the icon badge. Needs your own VAPID keys. | none (its own server) | `npx vitest run apps/push-lab` |

The Pages landing page is [`apps/index.html`](apps/index.html), and [`apps/pages.ts`](apps/pages.ts) assembles the site from the builds (`npm run build:pages`).

## Libraries and tools

Each folder has its own README, tests and public entry.

### LLM in production

| Folder | What it is | What it demonstrates | Test |
|---|---|---|---|
| [`gateway/`](gateway/) | The only code allowed to call the Claude API. Each call reserves its worst-case cost before it goes out. Models come from a registry of four built-in entries plus validated custom ones. The stores are in memory or in Postgres, through any client with `query(text, params)`. An optional observer gets one span per call, with an OpenTelemetry adapter. | Spending caps that hold through failed ledger inserts, cut streams and concurrent calls; a reservation the Postgres adapter writes in one atomic step; output validated with zod; error codes that say whether a call was billed | `npx vitest run gateway` |
| [`evals/`](evals/) | A variant runner, blinding, pluggable rubrics (a line-by-line judge for groundedness, plus classification and extraction scored in code), Wilson intervals, and a red-team runner. A CI gate compares a baseline run with a candidate run, and a single-file HTML report shows either. | On about 60 pieces per variant written from briefs built to provoke invention, the shipped variant invented a fact in 3% against 47% for the old prompt ([CASE-STUDY.md](evals/CASE-STUDY.md)); a gate where "inconclusive" has its own exit code and is never a pass | `npx vitest run evals` |
| [`content-forge/`](content-forge/) | An LLM writes catalogue entries for a fictional card game as structured output; each candidate must pass the catalogue's zod schemas, range rules and cross-references before it is promoted. | Per-candidate verdicts, so one bad candidate does not void the batch; pass rate per prompt version with Wilson intervals; a promote that never overwrites hand-written files | `npx vitest run content-forge` |
| [`grounded-assistant/`](grounded-assistant/) | The code between a booking assistant's model and the visitor: `decide()` and a money guard over each figure with a `$` before it. | A booking card only after five checks against the salon's tables; a 55-reply corpus with 19 pinned known misses; signed conversation history | `npx vitest run grounded-assistant` |

### Security

| Folder | What it is | What it demonstrates | Test |
|---|---|---|---|
| [`csp-build-guard/`](csp-build-guard/) | A CLI that audits a built site before deploy. It runs over every app here, and is also a composite GitHub Action and the npm package `@fedemedinilla/csp-build-guard`, with one public entry. | A Content-Security-Policy compared as sets; inlined secrets; lookbehind for older Safari; a JavaScript budget per page; a check that cannot run fails; `--sarif` output for code scanning | `npx vitest run csp-build-guard` |
| [`import-fences/`](import-fences/) | A config-driven checker that turns import rules into a failing test. The config is TypeScript or JSON with a JSON Schema. Also a composite GitHub Action and the npm package `@fedemedinilla/import-fences`. | This repository's own fences: one SDK importer, one key reader per app server, browser code with no Node built-ins, apps that use only a library's public entry; `--sarif` output for code scanning | `npx vitest run import-fences` |
| [`supabase-auth-hardening/`](supabase-auth-hardening/) | SQL that closes four gaps Supabase Auth leaves open: open sign-ups, pre-registered passwords, email changes, unlimited code guesses. | Each control tested in PGlite against Supabase's default grants, next to a test that reproduces the gap without it; a read-only audit of RLS, grants and `search_path` | `npx vitest run supabase-auth-hardening` |
| [`safe-markdown/`](safe-markdown/) | An escape-first Markdown renderer for model replies shown with `innerHTML`. One file, no dependencies. | Every tag in the output written by the renderer; an XSS battery; a fast-check property test in jsdom | `npx vitest run safe-markdown` |
| [`safe-contact-form/`](safe-contact-form/) | A contact endpoint whose acknowledgment to the visitor cannot carry their links. | A honeypot, a skew-tolerant clock, an origin check behind proxies, a destination never taken from the request | `npx vitest run safe-contact-form` |
| [`wp-hardening/`](wp-hardening/) | A WordPress plugin with the hardening controls that can be set from PHP, each with a toggle, a Site Health test and `wp harden`, plus a read-only audit. | A guard per control that keeps it from breaking a site (REST stays up, HSTS without preload, CSP in Report-Only); server rules generated and checked, never written | `npm run test:php` |
| [`site-check/`](site-check/) | A passive website audit with a plain-language report. 37 fixed rules, no model, Python standard library only. `--compare` turns two stored runs into a before and after report and refuses runs that are not comparable. The stored run is `run.json`, with a published JSON Schema, and the `datos.json` of earlier versions is still read. `--lang en` writes the report frame and the rule names in English, while the rule sentences stay in Spanish in `run.json`. `--json` and `--sarif` give machine output. | A scope guard in the network layer; every printed number traced to its measurement; a `pyproject.toml` for PyPI, not published yet | `npm run test:python` |

### Data and correctness

| Folder | What it is | What it demonstrates | Test |
|---|---|---|---|
| [`amount-parser/`](amount-parser/) | A deterministic parser for one money amount in a Rioplatense Spanish sentence. Browser-safe, no dependencies. | A 194-phrase corpus as the spec; property tests with fast-check; `ambiguous: true` instead of a guess | `npx vitest run amount-parser` |
| [`idempotent-orders/`](idempotent-orders/) | Postgres functions and a TypeScript client for an order that survives a lost response and a double tap. | One order per client-made key with a fingerprint check; stock taken once however many confirms race; a four-way result that includes "unknown" | `npx vitest run idempotent-orders` |
| [`deterministic-sim/`](deterministic-sim/) | A replayable simulation core: seeded named streams, one rounding per formula, a canonical SHA-256 run hash. | A purity test on the syntax tree, fast-check replay properties, Claude Code guard hooks and a read-only reviewer agent | `npx vitest run deterministic-sim` |
| [`pdf-receipt/`](pdf-receipt/) | Delivery-note PDFs with pdf-lib alone, in Node or a browser tab. | A WinAnsi sanitizer that reports what it dropped; pagination; an amount size that fits the box | `npx vitest run pdf-receipt` |

### Testing, writing, automation and process

| Folder | What it is | What it demonstrates | Test |
|---|---|---|---|
| [`fake-supabase-auth/`](fake-supabase-auth/) | A fetch function that answers like Supabase Auth and PostgREST, for the real `@supabase/supabase-js` client. | Faking the wire instead of mocking `supabase.auth`; real ES256 and HS256 JWTs with a JWKS | `npx vitest run fake-supabase-auth` |
| [`slop-lint/`](slop-lint/) | A linter for the patterns that make writing read as generated, in English and Spanish. 52 rules, each with its source. A `slop-lint.config.json`, with a JSON Schema, sets rules per project and adds custom pattern rules, and `--list-rules` prints what applies. Also a composite GitHub Action and the npm package `@fedemedinilla/slop-lint`. | A deterministic pass before a model judge; every doc in this repository passes it in CI; inline suppression by rule id, with the reason kept in the output; `--sarif` output for code scanning | `npx vitest run slop-lint` |
| [`prose-rewriter/`](prose-rewriter/) | Rewrites a cover letter, an email, a follow-up or a WhatsApp message against slop-lint's findings, with the writer's CV as the only source of facts. `rewrite()` is in `prose-rewriter/src/rewrite.ts:59`; `npm run rewrite` runs its CLI. A private workspace, not published. | The model proposes edits over exact quoted spans and code applies them; an edit that adds a fact or loses one is reverted; injection flags on the text and the CV; an eval gate against a single-call baseline | `npx vitest run prose-rewriter` |
| [`style-refs/`](style-refs/) | The writing references of `prose-rewriter`: sources, principles, annotated excerpts and before and after examples per genre, as data. A private workspace, not published. | `validateRefs()` (`style-refs/src/index.ts:272`) checks the licensing of every source; `principlesFor()` (`:396`) picks the principles a prompt may show | `npx vitest run style-refs` |
| [`n8n-templates/`](n8n-templates/) | Thirteen n8n workflows for small businesses, the English versions of workflows I first published in Spanish. | Payment signature checks and idempotency where a repeat costs money; a test file per workflow that runs its nodes in an offline harness, which found six bugs; tables and Mermaid diagrams generated from the JSON files | `npx vitest run n8n-templates` |
| [`agent-playbook/`](agent-playbook/) | How coding agents work in a repository without real credentials: session hook, test environment isolation, a CI-has-no-secrets check, edit hooks, a read-only reviewer, a CLAUDE.md template. | A pinned Node verified by SHA-256; a test that fails if a workflow reads a secret or can write beyond its policy; protected paths the agent cannot edit with the file tools | `npx vitest run agent-playbook` |

## How I work

Each practice points to a file where it can be read.

- **A missing number never reads as zero.** Usage totals that come back null throw `invalid_usage_totals` instead of passing the cap check ([gateway/src/caps.ts](gateway/src/caps.ts)).
- **Every external boundary is validated.** Store reads return `unknown` and go through zod before use ([gateway/src/config.ts](gateway/src/config.ts)); model candidates go through the catalogue's own schemas ([content-forge/src/schemas.ts](content-forge/src/schemas.ts)).
- **Fake the wire, not the code.** The gateway tests drive the real Anthropic SDK client against a fake HTTP API that can cut a stream after any event ([gateway/test/helpers/fake-claude.ts](gateway/test/helpers/fake-claude.ts)).
- **What shipped is what was measured.** A variant is a list of exact edits on the production prompt, and a dump of the winner before release must equal a dump of the baseline after it ([evals/src/runner.ts](evals/src/runner.ts)).
- **A model only where a step needs judgment.** The model proposes a booking, and code decides whether it can happen and checks every price it wrote ([grounded-assistant/src/decide.ts](grounded-assistant/src/decide.ts)).
- **A fix comes with the test that reproduces the gap.** Each Supabase Auth control has a test that shows the hole without it ([supabase-auth-hardening/test/closed-signups.test.ts](supabase-auth-hardening/test/closed-signups.test.ts)).
- **Rules are tests.** The import fences, the no-secrets check on every workflow and the purity test of the simulation core fail the suite instead of relying on review ([agent-playbook/README.md](agent-playbook/README.md), [import-fences/repo.config.ts](import-fences/repo.config.ts)).
- **The tests are tested.** Stryker mutates the cap and cost code, and a run that scores below the threshold exits non-zero ([gateway/stryker.config.json](gateway/stryker.config.json)).
- **Too small to tell is not a pass.** The eval gate gives a small sample its own exit code instead of passing it ([evals/src/gate.ts](evals/src/gate.ts)).
- **Departures from the source are written down.** When a rule differs from the research report it came from, the rule carries a `deviation` field ([slop-lint/src/rules.ts](slop-lint/src/rules.ts)).

## Run everything

```sh
npm ci                 # exact versions from package-lock.json
npm run check          # tsc --noEmit over every TypeScript folder (strict)
npm test               # Vitest suites of every TypeScript folder
node import-fences/cli.ts --config import-fences/repo.config.ts   # the import fences
npm run build:packages # compiles the four npm packages to their dist/ folders, as npm pack does
npm run pack:check     # packs each of the four as npm would, installs the tarball and checks it
npm run build:apps     # production build of each app under apps/, into dist/apps/
npm run guard:apps     # csp-build-guard over each app build, with its own config
npm run test:python    # site-check's unittest suite
npm run test:php       # wp-hardening: composer install from the lock, php -l, PHPUnit
npm run lint:docs      # slop-lint in Markdown mode over every README and doc a reader opens
npm run build:docs     # the docs site: npm ci in docs-site/, sync from the READMEs, astro build, link check
npm run mutation       # StrykerJS over gateway, grounded-assistant and amount-parser; several minutes
npm run bench          # the six benches, into reports/bench/result.json
npm run bench:compare  # compares that result with test/bench/baseline.json; exit 1 on a regression
npm run evals:gate -- baseline.json candidate.json            # exit 0 pass, 1 fail, 2 refused, 3 inconclusive
npm run evals:report -- baseline.json candidate.json out.html # the two stored runs as one HTML file

# SARIF 2.1.0 logs for code scanning, from three of the CLIs that write them (site-check has --sarif too)
node slop-lint/cli.ts --lang en --format markdown --sarif README.md > slop-lint.sarif
node csp-build-guard/cli.ts --dir dist/apps/caja --config apps/caja/csp-guard.config.json --sarif --sarif-base . > caja.sarif
node import-fences/cli.ts --config import-fences/repo.config.ts --sarif > import-fences.sarif
```

On 2026-12-22, `npm test` ran 7,834 tests in 403 files, `npm run test:python` ran 865 (four skipped) and `npm run test:php` ran 236 (one skipped). The fences checked 42 rules in 876 files with no violation. Tests never call a real API and never need a key. Live runs are opt-in scripts listed in each folder's README. The ones that call the Claude API read `ANTHROPIC_API_KEY` and exit before any call when it is missing, and the app servers start without it and answer "not available". [.github/workflows/ci.yml](.github/workflows/ci.yml) runs the first twelve commands above on every push to `main` and every pull request, `build:packages` inside `pack:check`. The PHP job (`wp-hardening (PHP)`) is the exception. It runs its steps only when `wp-hardening/` or the CI files changed ([.github/scripts/changed.sh](.github/scripts/changed.sh)), and passes under its name otherwise. CI runs all of them with no secrets and with placeholder values for the apps' secret variables, so the guard searches each build for them. A separate job runs the three actions from this checkout and checks that each SARIF file parses. They are `uses: ./slop-lint` on the docs, `uses: ./csp-build-guard` on the Caja build and `uses: ./import-fences` on the repository. It does not upload them, since that would need `security-events: write`.

Mutation testing and the benchmarks are not part of `npm test`. [.github/workflows/quality.yml](.github/workflows/quality.yml) runs both every week. With StrykerJS 10.1.1, the mutation score was 100.00% for `gateway` and 73.76% for `amount-parser` on 2026-11-18 ([pull request #26](https://github.com/Fedemedinilla/applied-ai-toolkit/pull/26)), and 85.29% for `grounded-assistant` on 2026-12-27. Each of those READMEs lists what survived in its own dated run, and [test/bench/README.md](test/bench/README.md) gives the method of the benchmarks.

## Requirements

Node 24 (the version is in `.node-version`), Python 3.11 or newer for site-check, and PHP 8.1 or newer with Composer for wp-hardening. Node 24 runs the TypeScript sources directly (type stripping), so working in the repository needs no build. The apps under `apps/` build with Vite, and the four npm packages (listed under Packages) compile to JavaScript only when they are packed, because Node does not strip types inside `node_modules`. The docs site in `docs-site/` has its own `package.json` and lockfile, which `npm run build:docs` installs.

## Packages

Four folders are published as npm packages. The first version of each was published by hand on 2026-12-09, and every version since comes from CI with npm provenance.

| Package | Folder | What it ships |
|---|---|---|
| `@fedemedinilla/claude-gateway` | [`gateway/`](gateway/) | The gateway's public entry, compiled to JavaScript with declarations |
| `@fedemedinilla/slop-lint` | [`slop-lint/`](slop-lint/) | `lint`, the rules and their types, the config validator and its JSON Schema, and the `slop-lint` bin |
| `@fedemedinilla/import-fences` | [`import-fences/`](import-fences/) | `check`, the config loader, the SARIF log, and the `import-fences` bin |
| `@fedemedinilla/csp-build-guard` | [`csp-build-guard/`](csp-build-guard/) | One entry with `runGuard`, the config loader, the text report and the SARIF log, and the `csp-build-guard` bin |

Each README has an Install section. Releases go through Changesets and the `release.yml` workflow with npm trusted publishing, so no npm token is stored; [.changeset/README.md](.changeset/README.md) gives the steps. `npm run pack:check` installs each tarball outside the repository and checks it, in CI on every run.

`slop-lint/`, `csp-build-guard/` and `import-fences/` are also composite GitHub Actions (`uses: Fedemedinilla/applied-ai-toolkit/slop-lint@<commit SHA>`). Each writes a SARIF file that `github/codeql-action/upload-sarif` can send to code scanning. Their READMEs document the inputs and give a full workflow.

## Dependencies

The runtime dependencies are `@anthropic-ai/sdk` and `zod`, plus `pdf-lib` for `pdf-receipt` and `web-push` for the push-lab server. Development uses TypeScript, Vitest, `@types/node` and `@changesets/cli` for releases. `@stryker-mutator/core` and `@stryker-mutator/vitest-runner` run the mutation tests. Vite builds the apps, and jsdom runs the DOM tests. fast-check drives property tests in `amount-parser`, `pdf-receipt`, `idempotent-orders`, `deterministic-sim`, `safe-markdown` and Caja. `@electric-sql/pglite` runs real Postgres in process for the gateway's Postgres store, `idempotent-orders`, `supabase-auth-hardening` and the chat widget's store test. `fake-supabase-auth` is tested through the real `@supabase/supabase-js` client, and `@types/web-push` types the push-lab server. Versions are exact (`.npmrc` sets `save-exact`) and are in `package.json`. wp-hardening's dev dependencies (PHPUnit, Brain Monkey, Mockery) are locked in `wp-hardening/composer.lock`. site-check, slop-lint, safe-markdown and deterministic-sim have no runtime dependencies. The docs site keeps Astro and `@astrojs/starlight` in `docs-site/package.json`, out of the root lockfile.

## Fixtures and data

Every fixture is fictional, and no client data, real diagnostic run, conversation log, key or account identifier is included. The evals use an invented bicycle workshop, and Caja a fictional bakery. `pdf-receipt`, Receipt and the chat widget's demo tenant use a fictional plant nursery. The writer uses an invented bilingual school. The `grounded-assistant` library and the salon assistant use a fictional Buenos Aires salon, `content-forge` a fictional card game, and `deterministic-sim` an invented dice tournament. The `site-check` tests and the site checklist use a fictional school under the reserved `.test` domain. Real suffixes and mail providers (`com.ar`, `edu.ar`, `gmail.com`) appear only where a test checks suffix, registry or webmail handling, or where the CLI refuses a `.test` address outside its test options. Phone numbers are zero-filled. The `supabase-auth-hardening` tests use addresses under `example.test` and a fake bcrypt string. The `wp-hardening` tests use `.example` hosts and documentation IP ranges, plus private addresses and the first address past a range for the boundary cases. The other folders use `.example` or `.test` hosts and `YOUR_...` placeholders.

## License

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Federico Medinilla.

To report a vulnerability, read [SECURITY.md](SECURITY.md); to send a change, read [CONTRIBUTING.md](CONTRIBUTING.md).

How the repository is kept up between releases (audits, Dependabot, the quarterly review and the release checklist) is in [MAINTENANCE.md](MAINTENANCE.md).
