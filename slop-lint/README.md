# slop-lint

slop-lint flags the patterns that make a cover letter read as generated, in English and Spanish. Among them are template phrases, overused vocabulary, negative parallelism, participle tails, throat-clearing openers, summary closers, Markdown in a plain-text field and flat sentence rhythm. It is a pure TypeScript function and a CLI with no runtime dependencies. It is meant as the deterministic first pass in a writing pipeline: it catches the mechanical failures for free, before a second model scores the letter against a rubric.

The 52 rules come from a deep-research report I commissioned and curated (what it covers is in [research/PROMPT.md](research/PROMPT.md)). Each keeps the report's id, evidence tag and source. Three checks the report gives without an id got one here (LEX-07, LEX-08, MED-01); OFI-01 applies the report's rule of that name with the section 8.2 threshold.

Porting the report's regexes to JavaScript turned up bugs in them. `\b` is ASCII-only, so its Spanish participle-tail pattern could never match "Lideré". Its placeholder pattern, compiled with `i`, read `<div>` as an unfilled placeholder and disqualified any text in brackets, "[sic]" included. Each fix is recorded in the rule's `deviation` field; see Design decisions.

## Install

```sh
npm install @fedemedinilla/slop-lint
npx slop-lint letter.txt --lang en
```

```ts
import { lint } from '@fedemedinilla/slop-lint';
import type { LintOptions, LintResult } from '@fedemedinilla/slop-lint/types';
```

The package entry is built from `src/lint.ts` (`lint`, `RULES`, `appliesTo`, `rawMatches`), and `@fedemedinilla/slop-lint/types` holds the types of `src/types.ts`. `@fedemedinilla/slop-lint/config` is `src/config.ts` (`validateConfig`, `settingsFor`), for a caller of `lint()` that reads a config itself and passes the result as `rules` and `suppressions`. `@fedemedinilla/slop-lint/config.schema.json` is the config's JSON Schema. The `slop-lint` bin is built from `cli.ts` and takes the same arguments as `node slop-lint/cli.ts`. Inside this repository nothing changes. Node runs the `.ts` files directly, and the paths below stay as they are.

- **The package ships JavaScript.** Node does not strip types for files inside `node_modules`, so `npm pack` compiles `cli.ts` and `src/` to `dist/` with [`tsconfig.build.json`](tsconfig.build.json), with declarations and source maps. The `.ts` sources are not shipped, so each source map carries their text (`inlineSources`), and there are no declaration maps, which could only point at those missing files. Its `rewriteRelativeImportExtensions` turns each `./x.ts` import into `./x.js`. The `.d.ts` files keep the `.ts` specifiers, which TypeScript resolves to the `.d.ts` next to them; `npm run pack:check` typechecks a strict consumer against them.
- **No runtime dependencies**, as in the repository.
- **`import` and `require()` both load it.** Each `exports` entry pairs `types` with `default`, not `import`. TypeScript reads `types` under `node16`, `nodenext` and `bundler` resolution, so a CommonJS file typechecks against the package, and Node 24 loads an ES module through `require()`. The older `node10` resolution, deprecated in TypeScript 6, ignores `exports`. It finds the main entry through the top-level `types` field, but not `/types` or `/config`, which need one of the other three. With an `import` condition alone, that file compiled cleanly and then failed at runtime with `ERR_PACKAGE_PATH_NOT_EXPORTED`. `npm run pack:check` loads each entry both ways.
- **Node 24 or newer** (`engines`). That is the only version the tests and CI run, from `.node-version`. The compiled output may run on older versions, but none is tested, so none is claimed.
- **The build is checked as installed.** [`test/packaging/pack-check.ts`](../test/packaging/pack-check.ts) packs the package, installs the tarball outside the repository, compares its exports with the source, and runs the installed bin and `node slop-lint/cli.ts` on the same files to compare output and exit code.

## Run it

Offline, no key, from the repository root:

```bash
npm test                                   # all folders
npx vitest run slop-lint                   # only this folder
npm run check                              # tsc --noEmit, strict
node slop-lint/cli.ts slop-lint/fixtures/cover-letters/en-before.txt --lang en
node slop-lint/cli.ts slop-lint/fixtures/cover-letters/es-rioplatense-after.txt --lang es --json
printf 'Uso dbt con el equipo de datos.' | node slop-lint/cli.ts - --lang es --anchors "dbt,Contoso Agro"
node slop-lint/cli.ts README.md slop-lint/README.md --lang en   # Markdown, one summary line per file
node slop-lint/cli.ts README.md slop-lint/README.md --lang en --sarif > slop-lint.sarif   # for code scanning
npm run lint:docs                          # every README and the case study; fails on a tier 1 finding
node slop-lint/scripts/rules-table.ts      # prints the rule table below from the catalog
node slop-lint/cli.ts --list-rules         # every rule that applies, after slop-lint.config.json if there is one
node slop-lint/cli.ts draft.txt --lang es --genre email --variety rioplatense   # an email, not a letter (see Genres)
```

The CLI exits 1 when a level 1 rule fires in any of its files, 0 otherwise, and 2 on bad usage, a config file it cannot use or an unreadable file. That lets it gate a pipeline. `--lang` is required unless a config file sets the language (see Config file). The first two findings of the first command, and its last line:

```text
slop-lint/fixtures/cover-letters/en-before.txt:2:1    L1 high       LEX-03    Banned cover-letter phrase.
    "I am writing to express" -> Replace it with a fact from the CV: a project, a tool, a number, a year.
slop-lint/fixtures/cover-letters/en-before.txt:2:28   L1 high       LEX-03    Banned cover-letter phrase.
    "keen interest" -> Replace it with a fact from the CV: a project, a tool, a number, a year.
...
11 findings (L1 5, L2 4, L3 2); slop score 0/15; fails tier 1
```

Input is plain text by default, the way a portal's text field receives it. A file whose name ends in `.md` is read as Markdown instead, and `--format text` or `--format markdown` overrides that choice. Standard input is always text unless `--format` says otherwise. See Markdown mode below.

Two habits for files that someone else wrote:

- **Put `--` before a glob.** The shell passes the name of a file as it is, so with `*.md` a file named `--config=notes.md` is an option and its neighbour becomes the config. In `slop-lint --lang en -- *.md` every argument after `--` is a file. `-` is still standard input there. A glob that starts with `./` does the same in any version, and the action does that on its own.
- **The output quotes the file and stays text.** Control characters, the marks that reorder text and the `[` of `##[` are printed as `\u` escapes, in every format and on stderr, and a name that opens with `::` gets `./` in front. An escape sequence in a document cannot erase the findings above it on a terminal, and a line of it cannot be a GitHub workflow command in a job log.

From code, `lint` is a pure function:

```ts
import { lint } from './slop-lint/src/lint.ts';

const result = lint(letter, { lang: 'es', anchors: ['dbt', 'Contoso Agro'] });
const docs = lint(readme, { lang: 'en', format: 'markdown' });   // format defaults to 'text'
result.passesTier1;   // false if any level 1 rule fired
result.findings;      // [{ ruleId, level, severity, start, end, line, column, match, message, suggestion, detail? }]
result.score;         // { points, max: 15 }
result.stats;         // words, sentences, sentenceLengthCV, anchors, tier2Used, emDashes, ...

const chat = lint(message, { lang: 'es', genre: 'whatsapp', variety: 'rioplatense' });
chat.genre;           // 'whatsapp'; the key is absent for a cover letter, the default
```

`start` and `end` are UTF-16 offsets, so `text.slice(start, end) === match`. Node 24 runs the `.ts` files directly (type stripping), so there is no build step and no dependency beyond the repository's dev tooling.

## SARIF for code scanning

`--sarif` prints one SARIF 2.1.0 log to stdout for every input file, which is the format GitHub code scanning reads. It replaces the text output. It cannot be combined with `--json`, and asking for both is a usage error with exit 2 and nothing on stdout. The exit codes do not change, so a job can upload the log and still fail on a level 1 finding.

```bash
node slop-lint/cli.ts README.md docs/guide.md --lang en --sarif > slop-lint.sarif
printf 'I am passionate about data.' | node slop-lint/cli.ts - --lang en --sarif --sarif-uri letters/draft.txt
```

What the log holds:

- One run. `tool.driver` names slop-lint and lists, in catalog order, each rule that has a finding, with its id, its name as `shortDescription`, its message as `fullDescription`, its suggestion as `help`, the web address in its source as `helpUri` when the source has one, and its default level.
- One result per finding, with `ruleId`, `ruleIndex`, the level below, and a message that quotes the matched text and ends with the suggestion.
- `artifactLocation.uri` is the path as given on the command line, with forward slashes, without a leading `./`, each segment percent-encoded. An absolute path is made relative to the working directory, and a path on another Windows drive is a usage error. Code scanning resolves the uri against the repository root, so run the CLI from there. Standard input gets the uri `stdin`, or the one `--sarif-uri` gives (only with `--sarif` and a `-` input).
- Lines and columns are 1-based, and `endColumn` is the column after the match. `lint()` counts columns in UTF-16 code units, as JavaScript strings do, and the text output prints those. The log counts Unicode code points, and its `columnKind` says so, because SARIF allows either unit and a reader has to know which one it gets. An emoji such as `🎉` is two columns in the text output and one in the log. The CLI drops a leading byte order mark before it lints, because editors and GitHub's file view do not show it, so it would push every column on line 1 one place to the right.
- `partialFingerprints` holds a SHA-256 of the rule id, the uri, the matched text, and how many times that rule already matched that text earlier in the file. No line or column goes in, so a paragraph added above a finding keeps its alert instead of closing it and opening a new one. ESP-02, EST-11 and OFI-01 judge the whole document, and their match is the whole prose, so their fingerprint leaves the matched text out and an edit anywhere keeps their alert too. A file named twice in one run (`a.md` and `./a.md`, or two globs that overlap) is reported once, under its first name, since its results would repeat with the same fingerprints.
- The same input gives the same bytes. No timestamp, host name or tool version goes in.

Each finding gets a SARIF level:

| finding | SARIF level |
|---|---|
| level 1, any severity | `error` |
| level 2 or 3 with severity high or disqualify | `error` |
| level 2, severity medium or low | `warning` |
| level 3, severity medium or low | `note` |

Level 1 fails the CLI, so it is an error. A high finding costs 3 of the 15 score points even when it is budgeted, so it is shown as strongly as a level 1 finding. Today that is ESP-02, anchor density, the one level 2 rule with severity high. It stays out of the exit code, which follows level 1 alone. Level 2 findings are tolerated up to a budget, which makes them warnings. Level 3 context words pass next to an anchor, so the reader decides, which is what a note is for.

## Use it in CI

This folder is also a composite GitHub Action. It installs Node 24 with `actions/setup-node`, pinned by commit SHA, expands the file patterns, and runs `cli.ts` once for the job log and, when `sarif-file` is set, once more for the SARIF log. A workflow that lints the docs on every pull request and uploads the findings to code scanning:

```yaml
name: Prose

on:
  pull_request:
  push:
    branches:
      - main

permissions:
  contents: read

jobs:
  slop-lint:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false

      # Pin a commit of this repository, the same way as any other action.
      - id: slop
        uses: Fedemedinilla/applied-ai-toolkit/slop-lint@<commit-sha>
        with:
          files: |
            README.md
            docs/**/*.md
          lang: en
          sarif-file: results/slop-lint.sarif
          fail: false

      - uses: github/codeql-action/upload-sarif@33d7b85da1a04171e211befe2c739303b9a4c066 # v4.39.3
        if: always() && steps.slop.outputs.sarif-file != ''
        with:
          sarif_file: ${{ steps.slop.outputs.sarif-file }}
          category: slop-lint
```

With `fail: false` the findings arrive as alerts and the job passes. With the default `fail: true` the lint step fails on a level 1 finding, and `if: always()` still uploads the log.

Inputs:

| input | required | what |
|---|---|---|
| `files` | yes | Paths or globs, separated by spaces or newlines. `**` matches across folders, skips hidden ones and does not skip `node_modules`. Only regular files count, and a pattern that matches none fails the step. A path cannot contain a space. |
| `lang` | no | `en` or `es`. Empty, the default, leaves the language to the config file, which can set it per folder. With neither, the step fails. |
| `format` | no | `text` or `markdown`. Empty, the default, reads a `.md` file as Markdown and anything else as text. |
| `genre` | no | `cover-letter`, `email`, `follow-up`, `whatsapp`, `doc` or `auto`, passed to `--genre`. Empty, the default, leaves it to the config file, and `cover-letter` without one. `whatsapp` and `doc` are experimental (see Genres). |
| `anchors` | no | Comma-separated anchor terms, passed to `--anchors`. |
| `config` | no | Path of a config file, passed to `--config`. Empty, the default, looks for `slop-lint.config.json` from the workspace root (see Config file). `lang`, `format`, `genre` and `anchors`, when set, win over it. |
| `sarif-file` | no | A path to write the SARIF log to, as well as the text output. Its folder is created. |
| `fail` | no | `true` (the default) fails the step on a level 1 finding. `false` never fails on findings. |

Outputs:

| output | what |
|---|---|
| `sarif-file` | The path the SARIF log was written to, or empty when `sarif-file` was not set. |
| `exit-code` | The CLI's exit code: 0, 1 or 2, as in Run it. It is 2 when the SARIF file could not be written, and empty when the step stopped before running the CLI. |

How it behaves, and why:

- **Inputs are data, never code.** No `${{ inputs.* }}` expression appears inside the run script. Each input reaches it through `env:` and is quoted there, so a value such as `$(touch pwned)` is a pattern that matches nothing. `test/action.test.ts` reads `action.yml` and fails if an expression ever lands in a run block.
- **Exit 2 always fails the step.** A pattern that matches nothing, a bad `lang` or `format`, or an unreadable file means the lint did not run. `fail: false` is for findings, and a broken configuration that passes would hide every finding from then on.
- **Paths are relative to the workspace.** The step runs in the checkout, so the uris in the log match the repository. A checkout into a subfolder (`path:` on actions/checkout) would need the patterns and the uris to start from that folder, which this action does not do.
- **A path that starts with `-` gets `./` in front**, so the CLI reads it as a file and not as an option.
- **The log cannot give orders to the runner.** The script stops GitHub's workflow commands (`::stop-commands::`) while it runs, with a random token, and turns them on again when it ends. A pull request that adds a file named `::error title=Blocked::a.md` gets a line of text and no annotation.
- **setup-node stays set up.** The composite step changes the job's Node to 24 for the steps after it too.

## Markdown mode

The rules were written for a cover letter, but this repository also lints its own docs with them (`npm run lint:docs`, which CI runs after the tests). Read as plain text, a README fails on its own syntax: FMT-01 fires on every list marker, and the rules match inside code blocks, tables and the quoted examples of this file. With `format: 'markdown'`, `lint()` first builds a masked copy of the document:

- Fenced code blocks, inline code, tables, HTML comments, inline HTML, images, link URLs and the brackets around link text are replaced by spaces. The link text stays.
- So are heading, list and quote markers, emphasis markers and the backslash of an escape.
- Newlines are kept and nothing is deleted, so the copy has the same length as the file. Every finding's offsets, line and column point into the original, and its `match` is the original text.

The rules then run on that copy, with three differences from text mode:

- Rules marked `plainTextOnly` are skipped. Today that is FMT-01, Markdown in a plain-text field, which is the point of a Markdown file. FMT-02 (emoji), FMT-04 (placeholders) and FMT-05 (revelation colons) still apply, because they are about the prose, not the syntax.
- Sentences are split block by block. In plain text, a line that starts in lowercase continues the sentence above it. Once the markers are gone, the lowercase list in The section 15 letters below would read as one sentence of 51 words. A sentence that starts with inline code is also split from the one before it.
- EST-10, the long-sentence check, reads paragraphs, plus list items that hold two or more prose sentences. A list item with one sentence is usually a label and an inventory, like the test files listed under What the tests cover, and its length is the length of what it lists. Headings and quotes are left out.

Inline code counts as an anchor. It names a file, a command or a field, which is something a reader can check, and masking it would otherwise drop it from the anchor density (ESP-02). A Spanish month or weekday counts too, in lowercase as Spanish writes it, since English already counts "November" or "Friday" by its capital.

A quoted example of a banned phrase is still a match. To lint a document that lists banned phrases on purpose, as this one does, wrap the examples in directives:

```markdown
Words such as <!-- slop-lint-disable -->"robust" and "seamless"<!-- slop-lint-enable --> are reported.

<!-- slop-lint-disable-next-line -->
- SIN-EN-01 flags "actually" in its English sense.
```

These directives carry no rule id, and they are a mask. Everything between `slop-lint-disable` and `slop-lint-enable` is masked like code, inside a line or across paragraphs; a `disable` without an `enable` runs to the end of the file. `slop-lint-disable-next-line` masks the line after the comment. Directives are HTML comments, so they do not show on a rendered page, and they only work in Markdown mode. Inside a code block they are code, which is why the example above is not applied. A directive that names a rule id works differently. It hides nothing and records what it suppressed. See Inline suppression.

The Tier 2 budget, the colon budget and the em dash budget stay at their cover-letter sizes, which are the `cover-letter` genre's and the default. A README of 2,000 words spends them early, so it gets level 2 findings that a letter of the same density would not. They are reported, and they do not fail the run. The `doc` genre is meant for documents like a README, and `npm run lint:docs` passes it. It turns the colon rule off and keeps the other two sizes.

## Genres

A cover letter, an email, a follow-up, a WhatsApp message and an internal document are judged differently. An early question is the request in a mail, emoji are ordinary in a chat, a follow-up quotes the earlier message on purpose, and a design doc tags its evidence in brackets. `--genre` (or `genre` in `lint()` and in the config) picks a profile: `cover-letter`, the default, `email`, `follow-up`, `whatsapp` or `doc`. Without it the output is byte for byte what it was before genres existed, which the goldens and `test/cover-letters.test.ts` pin.

- **One table holds every choice.** `GENRE_PROFILES` in `src/genres.ts` says, per genre, which rules are off, which change level, severity or budget, the Tier 2 budget, and the structural thresholds. The 52 rules of the catalog are not edited per genre. The `cover-letter` profile repeats today's constants, and `test/genres.test.ts` fails if the two drift apart.
- **A mail may hold a short list.** In `email` and `follow-up`, FMT-01 keeps bold and headings at level 1, and a list becomes FMT-01-LIST at level 2, medium, reported once at its first item. A list of two or three items is not reported. One of a single item is, and so is one of four or more. The Australian Government Style Manual says "Don't use a list if you have only one item". It also says to make a list once a sentence would hold four items or more ([Lists](https://www.stylemanual.gov.au/structuring-content/lists), copied by hand on 9 December 2026, since the site does not load from the cloud). Reporting from four items on is our reading of that second rule, not the manual's. The two patterns joined are the catalog's. A config setting for FMT-01 applies to both parts. FMT-01-LIST can also be set by its own id under `ruleSettings`, and that setting wins for the list part, so `"FMT-01-LIST": "off"` allows lists in a mail and keeps bold and headings at level 1. The two ids are separate settings, so an override that sets FMT-01 leaves a FMT-01-LIST setting in place. In `cover-letter` and `whatsapp`, which do not split FMT-01, a FMT-01-LIST setting changes nothing.
- **A doc is not a letter.** `doc` is for internal documents, such as a design, a report, a handoff or meeting notes (design decision D19, 4 December 2026). It changes eight rules and keeps the rest:
  - FMT-04 still reports a placeholder such as `[COMPLETAR]` and still disqualifies the text. It leaves the report's evidence tags alone: `[MEDIDO]`, `[REPORTADO]`, `[CONSENSO]`, `[SÍNTESIS]`, `[NORMA]` and `[SIN VERIFICAR]` (`EVIDENCE_TAGS` in `src/genres.ts`). On the 12 human texts of its labelled set, the cover-letter profile disqualifies 8 for their tags and `doc` none (`test/doc-genre.test.ts`).
  - LEX-02 still reports "clave" as an adjective ("un punto clave"). It skips the noun, a password or an API key, when an article or another determiner comes before it ("la clave", "sin clave").
  - FMT-05 is off. A document's colons introduce lists, definitions and labels. Over the 73 files of `npm run lint:docs` on 9 December 2026, FMT-05 made 69 of the 96 findings of the cover-letter profile, on docs that pass the run.
  - ORT-02 is off, since straight quotes in a Spanish doc quote a key, a flag or a string as written.
  - FMT-01 is off, since headings, bold and lists are a document's structure. Lint it with `--format markdown` to leave its code and tables out too.
  - EST-09 is off, since a report says how it reached a result. EST-06 and CAR-03 are off, as in every genre that is not a letter.
- **Some rules run only in a genre.** A mail's closing formula, a follow-up's empty opener or the Markdown a chat does not format are not cover-letter rules, so they live outside the catalog of 52, in `GENRE_RULES`, and a profile adds them. A cover letter never runs them. Each has a source, like the catalog's (see Rules only some genres run).
- **Two of the new profiles are experimental.** Where the research gives no number for a genre, the profile keeps the cover-letter value. A labelled set measures their false positives ([research/genre-eval-report.md](research/genre-eval-report.md)). Most of it is fictional texts written for it. English WhatsApp adds 80 turns of MultiWOZ 2.2, written chat between two people, with every real place replaced (`scripts/multiwoz-sample.ts`, license in `research/MULTIWOZ-LICENSE`). A profile leaves experimental when no human text gets a level 1 finding and at most 2 % of human sentences get a level 2 one (`EXPERIMENTAL_EXIT` in `src/genres.ts`). `follow-up` meets it, with no human sentence reported at level 2. `email` meets it too, with no human sentence reported at level 2 out of 163. The two lists of three items that FMT-01-LIST used to report now pass, and the four slop lists, of one and of five items, are still reported. `whatsapp` meets it, with 1 of 177, an ESP-01 finding on a count of hotels. It is still held until each language has 149 human sentences, the number that can rule out 2 %. Its human texts hold 151 in English and 18 in Spanish, as `test/genre-threshold.test.ts` counts them. `doc` misses it, with 3 of 85. Two are ESP-01 findings on a time limit ("más de 20 minutos"), and one is EST-08 on a sentence with a time range. Its set is 20 fictional texts, 10 per language, and `guessGenre()` never picks `doc`. By text, the share a reader sees, none of the 14 human mails gets a level 2 finding. Neither do any of the 12 follow-ups, against 1 of 92 WhatsApp texts and 3 of 12 docs. The CLI names an experimental profile on stderr each time it uses one.
- **The config wins over the genre.** The profile applies to the catalog first, and a rule the config names keeps the config's setting. A caller that passes its own `rules` to `lint()` gets that list as given; the genre then brings its thresholds, its Tier 2 budget and its messages.
- **Messages follow the genre.** Seven catalog messages speak of a letter or a candidate. `src/messages.ts` holds their wording for the other genres, and a cover letter keeps the catalog's text.
- **The genre is never guessed in silence.** `lint()` takes it as given. `--genre auto` calls `guessGenre()`, which reads the subject line, a reference to an earlier message, greeting and sign-off, length, emoji and lines with no closing period. When it is unsure it says so on stderr. A short text with no greeting, sign-off or subject line is then linted as `whatsapp`, and any other unsure guess as a cover letter (`autoGenre()`), since a wrong guess turns rules off without a word. In the labelled set, `auto` lints 120 of 174 texts as their true genre ([research/genre-eval-report.md](research/genre-eval-report.md)), against 28 when every unsure guess fell back to a cover letter (0.3.0 in [CHANGELOG.md](CHANGELOG.md)). None of the 20 doc texts counts, since `guessGenre()` never picks `doc`, and 6 of them, under 60 words, are linted as `whatsapp`. Pass `--genre doc` for a document.
- **`--variety rioplatense` or `--variety neutral`** makes REG-01 flag every verb form of the other register, even in a text that uses only that one, with a message that names the variety instead of a mix. Without it REG-01 flags the minority register, as before.
- **`--previous <file>`** passes the earlier message of a follow-up. SEG-03 reads it, in `follow-up` only.
- **The score keeps its scale.** The 15 points are the cover-letter rubric's. In the other genres they are an inherited scale, not a rubric anyone has validated for that genre.
- **SARIF names the genre.** A run with a genre other than `cover-letter` carries `run.properties.genres`, the genre per file uri, and each rule is described with the level and severity the profile gave it.

## Config file

A team adapts slop-lint to its own writing with a `slop-lint.config.json`, without editing the source. The CLI looks for it in the working directory and then in each folder above it. The search ends after the folder that holds `.git`, or at the file system root, so the config of another project further up is never read. `--config <file>` names one, and `--no-config` ignores any. Without a config file the output is byte for byte what it was before config files existed, which five golden files pin.

```json
{
  "$schema": "./node_modules/@fedemedinilla/slop-lint/dist/schema/config.schema.json",
  "lang": "en",
  "anchors": ["dbt", "airflow"],
  "ignore": ["CHANGELOG.md", "vendor/**"],
  "ruleSettings": {
    "LEX-08": "off",
    "EST-10": { "level": 1, "severity": "high" }
  },
  "rules": [
    {
      "id": "X-CIRCLE-BACK",
      "name": "Meeting filler",
      "message": "House style bans this phrase.",
      "suggestion": "Say who answers, and by when.",
      "lang": "en",
      "level": 1,
      "severity": "high",
      "pattern": "(?<![\\p{L}\\p{N}])circle back(?![\\p{L}\\p{N}])",
      "flags": "giu"
    }
  ],
  "overrides": [
    { "files": ["docs/es/**"], "lang": "es" },
    { "files": ["drafts/**"], "ruleSettings": { "X-CIRCLE-BACK": "off" } }
  ],
  "suppressions": { "allowDisqualify": false, "mask": true, "failOnProblems": false }
}
```

| key | what |
|---|---|
| `$schema` | Path or address of [`schema/config.schema.json`](schema/config.schema.json), for completion and checks in an editor. The CLI ignores it. |
| `lang` | `en` or `es`, used when `--lang` is not given. With a `lang` here or in an override, `--lang` is optional. |
| `format` | `text` or `markdown` for every file, used when `--format` is not given. Left out, a `.md` file is Markdown and anything else is text. |
| `genre` | `cover-letter`, `email`, `follow-up`, `whatsapp` or `doc`, used when `--genre` is not given. Left out, `cover-letter`. See Genres. |
| `variety` | `rioplatense` or `neutral`, used when `--variety` is not given. Only REG-01 reads it. |
| `anchors` | Extra anchor terms, each trimmed and none blank. `--anchors` replaces them. |
| `ignore` | Globs of files to skip, even when they are named on the command line. Standard input is never skipped. |
| `ruleSettings` | Per rule id: `"off"`, or an object with a new `level` (1, 2 or 3), a new `severity` (`disqualify`, `high`, `medium`, `low`) or both. The id is a built-in rule's, a custom rule's, FMT-01-LIST, the list part of FMT-01 in `email` and `follow-up`, or a rule only some genres run, such as MAIL-01. |
| `rules` | Custom pattern rules (below). |
| `overrides` | A list of `{ "files": [globs], ... }` with any of `lang`, `format`, `genre`, `variety`, `anchors` and `ruleSettings` for the files that match. |
| `suppressions` | Three switches for the inline directives, all optional (see Inline suppression). |

How the values combine:

- **Flags win over the config.** `--lang`, `--format`, `--genre`, `--variety` and `--anchors` replace what the config says for every file, overrides included. A flag is typed for one run, and the config is the standing rule.
- **Every matching override applies, in the order written.** A later `lang`, `format`, `genre` or `variety` replaces an earlier one. `anchors` are added to the top-level list. A rule's setting replaces the earlier setting of that rule as a whole, so an override can turn a rule back on.
- **Globs are relative to the folder of the config file**, with forward slashes, and match the whole path. `*` stays inside one path segment, `?` is one character, and `**` crosses folders; `docs/**/a.md` also matches `docs/a.md`. There are no braces, character classes or negation. A glob that starts with `./` or ends with a slash is a config error, since no path has either form. Write `docs/**` for a folder. `README.md` is the one at the top, and `**/README.md` is every one. A file outside that folder matches no glob and gets the top-level settings.
- **A bad config is a usage error.** An unknown key, a wrong type, an id that names no rule or a regex that does not compile exits 2 with the file and the key path, such as `slop-lint.config.json: rules[0].flags: has the flag y; only g, i, m, s, u are supported`, and prints nothing on stdout. A typo that was skipped in silence would turn a setting off without anyone noticing.
- **The schema and the validator are both written by hand.** The package has no runtime dependency, so the CLI does not load a schema library. `test/config-schema.test.ts` runs the JSON Schema and the validator over the same 68 fixtures and fails when one accepts what the other rejects. Eight fixtures are rejected only by the validator, each for a reason a JSON Schema cannot state, such as a regex that does not compile.

A changed level changes what the rule does, as Levels describes. A level 1 rule fails the run. A level 2 rule is reported and passes. A level 3 pattern rule passes in a sentence with an anchor and otherwise joins the Tier 2 budget.

### Custom rules

A custom rule is a pattern rule. It is one regex, tested against the text the built-in rules read. Structural checks, which count instead of match, cannot be written in a config.

| field | required | what |
|---|---|---|
| `id` | yes | Starts with `X-`, then capitals, digits and hyphens. No built-in id starts with `X-`, now or later, so a custom rule can never replace a built-in one by taking its id. To change a built-in rule, use `ruleSettings`. |
| `name` | no | A short name for `--list-rules` and SARIF. The id when left out. |
| `message`, `suggestion` | yes | What is wrong and what to write instead, shown with every finding. |
| `lang` | yes | `en`, `es` or `both`. |
| `level`, `severity` | yes | As for the built-in rules. Level 2 has no budget, so every hit is reported. |
| `pattern` | yes | JavaScript regex source. |
| `flags` | no | Any of `g`, `i`, `m`, `s`, `u`, each once. `giu` when left out. `g` and `u` are always added, because the engine needs both. |

A custom finding looks like a built-in one in the text output, in `--json` and in `--sarif`, where the rule gets its own descriptor. Two things to know when writing one:

- **Word boundaries.** `\b` is ASCII-only in JavaScript, so write `(?<![\p{L}\p{N}])` and `(?![\p{L}\p{N}])` around a word, as the example does and as Design decisions explains.
- **Each span is charged once.** When a built-in hit of a stricter or equal level covers the same text, it keeps the finding and the custom one is dropped. A level 2 custom rule for a word that LEX-03 already bans adds nothing until LEX-03 is off.

What is checked about the regex, and what is not:

- It has to compile with its flags. If it does not, that is a usage error with the engine's own message.
- It may not match the empty string, on an empty text or at any position of one. Such a pattern matches between every two characters and has no text to report. The validator takes the lookarounds, `\b`, `^` and `$` out and tries what is left on the empty text, so a lookahead such as `(?=[Ss]ynergy)` or a bare `\b` is refused too. A few short probe texts catch the rest, such as a back-reference to an empty group.
- **Nothing limits how long it runs.** A pattern with nested quantifiers, such as `(a+)+$`, can take exponential time on some inputs, and JavaScript has no way to stop a regex that is running. A time budget would have to measure the clock, so the same file could pass on one machine and fail on a slower one, and the lint would stop being deterministic. A static check for dangerous patterns would miss some and refuse safe ones. So there is neither. The config file is reviewed like code, and the performance of a custom regex belongs to whoever adds it.

### A worked example

A docs team with English guides, Spanish guides under `docs/es/` and its own style sheet starts with what applies today:

```bash
npx slop-lint --list-rules
```

It writes the config at the repository root. English is the default and `docs/es/**` is Spanish. LEX-08 goes off, because the guides use its context words in every paragraph. The style sheet's banned phrase becomes `X-CIRCLE-BACK` at level 1, and the generated changelog is ignored. That is the example at the top of this section. Then it checks what the config did, for the tree and for one Spanish file:

```bash
npx slop-lint --list-rules
npx slop-lint --list-rules docs/es/guia.md
npx slop-lint README.md docs/guide.md docs/es/guia.md
```

The last command needs no `--lang`. In CI the action finds the same file, so the workflow passes only the globs:

```yaml
      - uses: Fedemedinilla/applied-ai-toolkit/slop-lint@<commit-sha>
        with:
          files: |
            README.md
            docs/**/*.md
```

One guide quotes a job posting that uses a banned phrase. Turning LEX-03 off for the folder would hide every other use of it. The directive below suppresses that one line, with the reason next to it:

```markdown
<!-- slop-lint-disable-next-line LEX-03: quoted from the posting -->
> The posting asks for someone "passionate about data".
```

When the quote is later removed, the directive matches nothing and the next run reports it as SUP-01, so it does not stay behind.

### List the rules

`--list-rules` prints every rule the config leaves on, for both languages. A rule runs only on files of its language, which the `lang` column shows, so a Spanish file never runs the rules marked `en`. Each row has the id, level, severity, language, kind, source (`built-in` or `config`) and name, with the default next to a level or severity the config changed. The rules that are off come last. With one file argument it applies that file's overrides. `--json` prints the same as `{ config, rules, off }`. It needs no input file and does not read `--lang`.

```text
id             level  severity    lang  kind        source    name
LEX-01         1      high        es    pattern     built-in  Tier 1 phrases (Spanish)
...
EST-10         1      high        both  structural  built-in  Long sentence (default: level 2, medium)
X-CIRCLE-BACK  1      high        en    pattern     config    Meeting filler
52 rules: 51 built-in, 1 from the config; 1 off (LEX-08)
config: slop-lint.config.json
```

## Inline suppression

In Markdown mode a comment can suppress the findings of the rules it names. The comment does not show on a rendered page.

```markdown
<!-- slop-lint-disable LEX-03, FMT-02: examples from the old template -->
Two paragraphs that quote the old template.
<!-- slop-lint-enable -->

<!-- slop-lint-disable-next-line LEX-03 -->
A single line.
```

- `slop-lint-disable RULE-ID` suppresses the named rules after the comment, up to the next `slop-lint-enable` or the end of the file. `slop-lint-enable RULE-ID` closes only that rule.
- `slop-lint-disable-next-line RULE-ID` suppresses them for the findings that start on the line after the comment.
- Several ids are separated by commas or spaces. The text after a colon is the reason. It is kept in `--json` and becomes the SARIF `justification`.

The rules, with the reason for each:

- **A suppressed finding is kept, not dropped.** It leaves `findings`, so it does not count for the exit code, the verdict or the score. The summary line ends with `; 2 suppressed`, `--json` lists each one under `suppressed` with the line and column of its directive, and `--sarif` gives it a result with `suppressions: [{ "kind": "inSource" }]`. A reviewer can still see what was waved through, and code scanning shows the alert as suppressed, not as fixed.
- **Suppression never changes another finding.** The rules run as if the directive were not there, and the directive is applied to the finished findings. A suppressed hit has already spent its rule's budget and its slot in the Tier 2 pool. Otherwise, suppressing the third Tier 2 word would decide whether the fourth is reported.
- **An unused suppression is reported.** A directive whose rule has no finding in its range is SUP-01, at the directive's position. Without that, a directive outlives the sentence it was written for and covers the next finding of that rule in its range, which nobody reviewed. A budgeted hit that was within budget is not a finding, so a directive on it is unused too. When two directives of one rule cover a finding, the narrower one takes it and keeps its reason, and the wider one is reported if nothing else uses it.
- **A disqualify rule cannot be suppressed inline.** FMT-04, an unfilled placeholder, sets the score to 0 because the text cannot be sent as it is. A comment next to the text is written by whoever wrote the text, which may be the model that left the placeholder. The directive is refused as SUP-02 and the finding stays. `"suppressions": { "allowDisqualify": true }` allows it, in the config file, where the change is reviewed once for the repository. The check uses the rule's severity after `ruleSettings`, so a rule raised to `disqualify` is protected too.
- **A directive that cannot be applied is reported**, as SUP-03. That covers a rule id that is misspelled, that does not exist or that the config turned off, and an enable for a rule with no open disable. It also covers a rule that never runs on the file, such as a Spanish rule in an English file or a plain-text rule in Markdown. A silent no-op would look like a working suppression.
- **Plain text has no inline syntax.** Text mode lints the text as it will be sent, in a portal's field or an email. A marker inside it would be part of the letter. For plain text, change the rule for those files in the config with `ruleSettings` or an override.

SUP-01, SUP-02 and SUP-03 are directive problems, not prose rules. They are printed after the findings in the text output, listed under `directiveProblems` in `--json`, and are warnings in `--sarif`. They are not in `findings`, cost no points and are not in `--list-rules`. They do not change the exit code unless the config sets `"suppressions": { "failOnProblems": true }`, which makes the CLI exit 1 on any of them. The keys `suppressed` and `directiveProblems` are present in `--json` only when they hold something, so the report of a file without directives has the shape it always had.

The directives without a rule id, described under Markdown mode, are a different tool. They are a mask. The span is hidden from every rule, as code is, and nothing is recorded. This file uses them around the banned phrases it quotes. A mask also hides a placeholder from FMT-04. To have every exception named, set `"suppressions": { "mask": false }`. Each mask is then refused as SUP-02 and its text is linted. What Markdown mode never lints stays out either way: code, tables, comments, image descriptions and link addresses. A reviewer sees those in the diff, not in the report.

## What it does not do

- **It does not run code from the config.** The config is JSON. A custom rule is one regex, and there are no plugins, no JavaScript rule files and no custom structural checks.
- **It does not limit the running time of a custom regex**, for the reason given under Custom rules.
- **It does not merge config files.** The nearest file is the only one read. There is no `extends`, no cascade through parent folders and no user-level file.
- **It does not find files.** `ignore` removes files from the ones named on the command line, and the shell or the action expands the globs. There is no `include` key.
- **It does not read directives in plain text**, and a directive cannot change a rule's level, set anchors or switch the language. Those belong in the config.
- **It does not fix anything.** There is no `--fix`. The suggestion is for a person or for the next model call.
- **It does not change budgets or thresholds from the config.** The Tier 2 budget, the per-rule budgets and the sentence-length limits come from the genre's profile in `src/genres.ts`, and for a cover letter they are the report's numbers. The config can pick a genre and turn a rule off or move it to another level, and that is all.
- **It does not keep a baseline** of known findings to ignore. A finding is fixed, suppressed by name or covered by a setting.
- **It does not detect who wrote a text**, as Limits and what is not included explains.

## Layout

| path | what |
|---|---|
| `src/rules.ts` | the catalog: every rule as data, with its regex per language, level, budget, message, suggestion, source, deviations from the report, known false positives, and a positive and near-miss example |
| `src/lint.ts` | `lint()`: matching, anchor and quote exemptions, overlap resolution, budgets, score |
| `src/structural.ts` | checks that count instead of match: anchor density, rhythm, long sentences, em dash and raya use, register mixing, nominalizations; each reads its numbers from the genre's thresholds |
| `src/genres.ts` | `GENRE_PROFILES`, `resolveRules()` and `guessGenre()`: what each genre changes from the catalog |
| `src/messages.ts` | the wording of the letter-bound messages for the other genres |
| `src/text.ts` | sentence splitting, words, anchors, offsets |
| `src/markdown.ts`, `src/markdown-blocks.ts` | Markdown mode: finds the fences and comments by the block rules of CommonMark, masks code, tables, comments, link URLs and markers with spaces, reads the disable directives, splits the document into blocks |
| `src/regex.ts` | Unicode-aware word boundaries |
| `src/config.ts` | the config file as data: its shape, the hand-written validator with key paths, custom rules, and `settingsFor()`, which resolves the settings of one file |
| `src/config-file.ts` | finds `slop-lint.config.json` and reads it; the only config code that touches the file system |
| `src/glob.ts` | the globs of `ignore` and `overrides` |
| `src/suppress.ts` | applies the directives that name rule ids: suppressed findings, and the SUP-01 to SUP-03 directive problems |
| `schema/config.schema.json` | JSON Schema of the config file, for editors; shipped in the package as `@fedemedinilla/slop-lint/config.schema.json` |
| `src/sarif.ts` | `toSarif()`: the SARIF 2.1.0 log, levels, code point columns, relative uris, fingerprints |
| `cli.ts` | command-line entry point |
| `action.yml` | the composite GitHub Action (Use it in CI) |
| `fixtures/cover-letters/` | the six letters of the report's section 15, all fictional |
| `test/fixtures/genres/` | two fictional emails, a follow-up and a WhatsApp message, pinned by `cli-genre.test.ts`; `genres.test.ts` lints all but `email-list-en.txt` |
| `research/PROMPT.md` | what the research report covers and where its rules live |
| `test/` | offline tests; `test/golden/` holds the CLI output that `output-regression.test.ts` pins |

## Levels

The report sorts vocabulary into three tiers and gives every catalog rule a threshold and a severity. The linter turns that into three levels:

- **Level 1, banned.** Any hit is reported, the text fails, and the CLI exits 1. A rule is level 1 when the report gives it threshold 0 and severity "disqualify" or "high".
- **Level 2, budgeted.** Hits are tolerated up to a budget and reported after it. The Tier 2 word lists share one budget of two per text, with no word used twice. Other rules have their own budget from the report (one intensifier, one abstract triad, one em dash in English) or a budget of 0 when their severity is medium or low.
- **Level 3, context words.** Words such as "team", "impact" or "experiencia" pass when their sentence holds an anchor: a number, a tool, a proper noun, a year. Without one, they count against the Tier 2 budget, as the report's decision rule says.

The shared budget is spent in reading order, so context words without an anchor can use it up before a Tier 2 word appears. <!-- slop-lint-disable -->In the English "before" letter, "drive" and "impactful" take the two free slots, and "dynamic", "fostering" and "align with" are reported.<!-- slop-lint-enable -->

A rule can hold alternatives whose source is weaker than its own, reported at a lower severity. LEX-04 has two, <!-- slop-lint-disable -->"this matters" and "why X matters"<!-- slop-lint-enable -->, from a commercial analytics firm the report tags REPORTADO. They spend the shared Tier 2 budget like any LEX-04 word, so one of them can push a later word past the budget. Once reported, they cost the low penalty instead of the medium one. A <!-- slop-lint-disable -->"why X matters"<!-- slop-lint-enable --> whose X holds a hit of LEX-04 or of another rule is dropped, and that hit is reported as it would be without the phrase. A severity set for LEX-04 in a genre or a config applies to them too.

## Design decisions

**Levels come from the report's columns, with two documented exceptions.** A rule's level follows from its threshold and severity, so a reviewer can check it against the source. The first exception is ESP-01, kept at level 2 because a regex cannot see the CV (see below). The second is EST-04, checked at every sentence start because a model also clears its throat in the middle of a paragraph. The participle-tail rule (EST-08) has threshold 0 but medium severity and known false positives, so it is a level 2 warning. The report's own English "after" letter shows why: "cutting it from three days to four hours" is a participle tail with the number in it, and it should not fail the letter.

**Word boundaries are Unicode lookarounds, not `\b`.** In JavaScript, `\b` only knows ASCII word characters, even with the `u` flag, so `/Lideré\b/u` never matches "Lideré la". The report's Spanish participle-tail regex uses `é\b` and `ó\b`, so it could not match a preterite such as "Lideré" or "logró". Every pattern uses `(?<![\p{L}\p{N}])` and `(?![\p{L}\p{N}])` instead, and a test pins the difference. With the boundary fixed, the report's regex still missed both of its own section 15 examples, so EST-08 adds a short list of consequence gerunds after a comma or dash. Each change of this kind is written in the rule's `deviation` field.

**The catalog carries its own tests.** Every rule has at least one example that must fire and one near-miss that must not. The near-miss for the Tier 2 word "clave" is "palabra clave", the one for <!-- slop-lint-disable -->"pivotal"<!-- slop-lint-enable --> is "pivot table", and the one for the dequeísmo rule is "Me alegro de que". The test suite iterates over the catalog, so a new rule without both examples fails the suite. The same test compiles every regex with `giu` and with the rule's declared flags. Rules that do not need case folding compile without `i`, and two must not have it. Under `iu`, `\p{Lu}` also matches lowercase letters, so the Title Case check would fire on every line, and `<[A-Z_ ]{3,}>` would treat `<div>` as an unfilled placeholder. A test pins the missing flag on both, and each carries the near-miss that would catch it coming back.

**A disqualifying rule has to be narrow.** FMT-04 sets the score to 0, so a false positive costs the whole letter. The report's bracket pattern matched any bracketed text: "[sic]", "[2023]", "[pandas, numpy]", a citation "[12]". Here a bracket counts only when it looks like a placeholder. It starts with a capital, holds only letters, spaces and `_`, and has at most five words, as in <!-- slop-lint-disable -->"[Company Name]" or "[Nombre de la empresa]"<!-- slop-lint-enable -->.

**A closer is judged by its position.** "In conclusion" is a closing formula wherever it appears, but <!-- slop-lint-disable -->"Overall," and "Ultimately,"<!-- slop-lint-enable --> also open ordinary sentences. EST-05 counts those two only in the last two prose sentences. Earlier in the letter, <!-- slop-lint-disable -->"ultimately"<!-- slop-lint-enable --> is still a Tier 2 word.

**An anchor is whatever a reader could check.** A sentence has an anchor when it holds a digit, a number word, an acronym, a capitalized word that is not the sentence's first word (and not "I"), or a term the caller passes in. The caller's terms matter for tools written in lowercase, such as dbt or pandas, which the proper-noun test cannot see. The same test exempts the self-assessment rule (ESP-04) and the flattery rule (RET-01): "proactiva" fails alone and passes next to "en 2023 automaticé el cierre con Python".

**Each span of text is charged once.** "passionate about" is a Tier 1 phrase and contains the self-assessment adjective "passionate"; <!-- slop-lint-disable -->"Ultimately," is a summary closer and contains the Tier 2 word "ultimately".<!-- slop-lint-enable --> When one hit covers another, the stricter level keeps it, and on an identical span the earlier rule in the catalog does. Without this, a single phrase would cost the score twice and the counts in the report's annotations would not match.

**Sentence splitting is built for letters.** A line break ends a sentence, because salutations, signatures and portal text fields put one paragraph per line. The exception is a next line that starts in lowercase, which is how a hard-wrapped paragraph continues. Periods after titles ("Sra.", "Ms."), "pág.", "p. ej.", "e.g.", initials ("el señor J. Pérez"), single-letter acronyms ("U.S.") and decimals do not split. "etc.", "aprox.", "EE. UU.", "Inc." and a letter used as a name after a noun such as "plan" or "vitamina" ("plan B.") end the sentence only when the next word starts in uppercase: "etc. Después fuimos" is two sentences, "etc. para todo" is one. The cost is a proper noun right after them in mid-sentence, which is cut; "U.S." is never cut, so "the U.S. Army" stays whole and "in the U.S. Then" does too. Rhythm, anchor density, nominalization density and question placement only look at prose sentences (terminal punctuation and at least three words). "Dear Ms. Reyes," and the signature do not distort the coefficient of variation, and a department named under the signature adds no nominalizations.

**An inflated figure is a candidate, not a verdict.** The report makes "más de cuatro años" disqualifying when the CV says four. A regex cannot see the CV, so ESP-01 reports every "more than" or "más de" before a number, spelled-out numbers included, as a level 2 finding for the judge to confirm.

**The score is one rubric dimension, not the rubric.** The report's rubric has 100 points, and "absence of slop" is 15 of them. It is scored as 15 minus 3 per high finding, 1.5 per medium and 0.5 per low, and 0 with three or more high findings. That is the only part a linter can score without the CV and the posting, so it is the only part it scores.

**Dashes follow each language's norm.** The raya is a normative sign in Spanish (RAE, Diccionario panhispánico de dudas). The linter accepts one aside between rayas per letter. It flags a raya glued between two words, which is the English em dash copied over, and an aside that never closes. In English the em dash is correct punctuation and the problem is density, so the budget is one per letter. Wikipedia's list, read on 7 December 2026, files em dash overuse under its historical indicators (2022 to September 2026), because newer models are often made to avoid the dash. The same section cites a July 2026 study in which, of contemporary models, only Claude used more em dashes than professional writers. ORT-05 keeps its budget and severity.

**Quoted text is exempt from the lexical bans.** A letter that writes `the posting asks for a "proven track record"` is quoting the phrase, not using it. The Tier 1 phrase rules, the summary closer and the self-assessment rule skip matches inside straight, curly or angle quotes. A quotation stays inside one sentence and at most 80 characters long, quote marks included, so one stray quote mark cannot pair with a later one and exempt everything in between.

## What the tests cover

On 2026-12-29, `npx vitest run slop-lint` ran 874 tests in 39 files, all offline and without an API key:

- `rules.test.ts`: catalog integrity (unique ids, every regex compiles with `giu` and with its flags, no `i` on FMT-03 and FMT-04, a pattern per declared language, level 1 only for high or disqualifying rules, a source and section on every rule, its own source and a lower severity for a rule's weaker alternatives, one structural check per structural rule, every id listed in this README), and the positive and near-miss example of every rule.
- `lint.test.ts`: the shared Tier 2 budget and the no-repeat rule, Tier 3 words with and without anchors, caller anchors, overlap resolution, quote exemption and stray quote marks, closers by position, language filtering, the Unicode boundary, offsets, line and column, score weights, disqualification, purity, empty input, and the structural checks (register mixing, em dash and raya budgets, opening signs per sentence, openers at every sentence start).
- `esp-02-dates.test.ts`: a lowercase Spanish month or weekday counted as an anchor, a word that only holds one left alone, and the human follow-up ESP-02 used to report for its dates.
- `ofi-01-prose.test.ts`: OFI-01 counting only the prose, in cover-letter, email and follow-up. It leaves out the subject line of the follow-up it once reported, a signature naming a department, an English subject line, and list items with no final period. It still reports the same nouns in the prose, needs 24 words of prose in either language, and spans the prose.
- `est-11-email.test.ts`: EST-11 off in email and still on in a cover letter, and the two human mails of the labelled set it used to report.
- `negative-parallelism.test.ts`: EST-01 in Spanish with "solo", "solamente" or "simplemente" before "de" ("No se trata solo de diseño, se trata de resultados") as well as "solo" after it, and a "no se trata solo de" with no second clause left alone.
- `transitions.test.ts`: a transition that says what comes next ("Te cuento lo que hice, a ver si te sirve") left alone and a filler opener ("En el dinámico mundo actual") reported, in cover-letter, email, follow-up and whatsapp; no human sentence of the labelled set that opens with a transition reported; every filler opener the set marks as slop reported.
- `text.test.ts`: sentence splitting with abbreviations, initials, dotted abbreviations, decimals, line breaks and closing quotes; prose detection; anchor counting; offsets to line and column.
- `cover-letters.test.ts`: the six letters of section 15 (below).
- `widenings.test.ts`: the REG-02 and LEX-04 phrases added in 0.2.0, in every genre, with the Tier 2 budget they spend and the severity they are reported at, the hits inside X they never swallow, the noun "matters" they leave alone, line breaks between their words and "encantaría" without its accent or in NFD.
- `markdown.test.ts`: the masked copy keeps length and newlines; code blocks, inline code, tables, comments, link URLs and markers are masked; findings point into the original file; FMT-01 is skipped and the other rules still fire; list items do not merge into one sentence; EST-10 scope; inline code as an anchor; the three directives; text mode unchanged.
- `cli.test.ts`: exit codes 0, 1 and 2, `--help` and `-h` on stdout with exit 0, text and JSON output, stdin, `--anchors`, `--format` and the `.md` default, several files with one summary line each.
- `cli-double-dash.test.ts`: files named like an option after `--`, the options before it, standard input after it, `--list-rules` and SARIF with it, and `--` with no file.
- `output-regression.test.ts`: the text and JSON output for one file and for two, and the SARIF output for two, byte for byte against `test/golden/`, on a fixture with accents, emoji and a ZWJ sequence.
- `sarif.test.ts`: the level mapping for every level and severity, `helpUri` from the source references, uri normalization (`./`, absolute paths, Windows separators and drives, percent-encoding, the paths it refuses), code point columns on the multibyte fixture, regions across a line break, the log against a zod schema of what code scanning requires (`sarif-schema.ts`), clean input, several files, the same file given twice, determinism, and fingerprints that survive moved lines and columns, tell repeated matches apart, and count them again from 0 in each file.
- `wikipedia-source.test.ts`: the help link of every rule that cites Wikipedia's list of signs of AI writing opens the list itself, not the article about it, in the catalog and in SARIF. ORT-05 names its section and says Wikipedia now files it as a historical indicator.
- `cli-sarif.test.ts`: `--sarif` as a child process. The log validates, the exit codes stay, the bytes repeat and columns are code points. Several files share one run, uris are relative, and stdin is `stdin` or the `--sarif-uri` value. `--json` with `--sarif`, a misused `--sarif-uri`, an unreadable file or a Windows path exit 2 with nothing on stdout.
- `action.test.ts`: `action.yml` as text (no expression in the run block, every input through `env:`, setup-node pinned to the SHA in ci.yml, every input and output in this README), then its script, run with bash in a temporary workspace, against `**` globs, space and newline separators, `fail: false`, exit 2 on a pattern with no match or an unwritable SARIF file even with `fail: false`, inputs that look like shell code, a file named `-letter.txt`, the SARIF file and the outputs, and a `sarif-file` with a line break.
- `config.test.ts`: the globs; the validator's message and key path for 25 bad values; the `X-` prefix against the catalog; custom rules through `lint()` at each level; one charge per span next to a built-in rule; `settingsFor()` with settings, overrides in order, stdin and `ignore`.
- `config-schema.test.ts`: the JSON Schema and the hand validator over the same 68 fixtures in `test/fixtures/config/`, the top-level keys of both, and that the schema closes every object.
- `suppress.test.ts`: suppression by rule id for a region, a line and a span inside a line; several ids and a reason; budgets unchanged by a suppression; unused, refused and invalid directives with their position; the disqualify rule with and without `allowDisqualify`, at the severity the config gives; the mask turned off; the result's unchanged shape without directives.
- `genres.test.ts`: the cover-letter profile equal to no genre on every section 15 letter; the other profiles and the thresholds they take from the context; messages per genre; email, Markdown in a mail and FMT-01-LIST; follow-up; whatsapp; variety; `guessGenre`; and the rules only a genre runs (MAIL-01, MAIL-02, MAIL-03 in Spanish and English, SEG-03, WA-03).
- `stock-formulas.test.ts`: MAIL-04 on each English and Spanish formula at level 2 and severity low, in email, follow-up and whatsapp; never on a cover letter; the plain wording near each formula left alone; "quedo a tu entera disposición" charged once, by LEX-01; nothing on the human texts of the labelled set; LEX-01 on "disposicion" typed without its accent.
- `marketing-phrases.test.ts`: MAIL-05 on each English and Spanish phrase at level 2 and severity low, in email, follow-up and whatsapp, among them the three of the plan of 4 December 2026; never on a cover letter; the plain wording near each phrase left alone; "potenciar tu presencia digital" charged once, by MAIL-05, and an "exciting opportunity" subject once, by MAIL-03; nothing on the human texts of the labelled set.
- `follow-up-openers.test.ts`: SEG-01 on each English and Spanish opener and SEG-02 on an earlier message left unnamed, at level 2 and severity low, in follow-up only; the plain wording near each one left alone; "Retomo mi mensaje anterior" charged once; nothing on the human follow-ups of the labelled set.
- `whatsapp-markdown.test.ts`: WA-01 on `**bold**` and `# heading` at level 1, in whatsapp only; every format the WhatsApp Help Center documents, a single hash used as a number sign, a masked card number and a power left alone; the two texts of the labelled set that hold Markdown, and no human one.
- `genre-eval.test.ts`: the labelled set's validator and sentence spans; true and false positives and false negatives per rule and level, level 1 on human texts only, the false-positive rate by text, the confusion matrix at the current cuts, one valid file per genre and language, and the saved report kept in step with the set.
- `cli-genre.test.ts`: `--genre` against the golden of each new genre, the experimental note on stderr and its absence for follow-up, cover-letter unchanged, the `auto` guess with its fallback, `--variety`, `--previous` and SEG-03, the rule list per genre, SARIF, and the config's genre.
- `fmt-01-list.test.ts`: FMT-01-LIST once per list, at its first item, in email and follow-up; two lists apart; blank lines inside a list; a single item; bold left to FMT-01; the short-list cut, with lists of one to five items, numbered items and each list judged by its own count.
- `doc-genre.test.ts`: the doc profile. It leaves evidence tags alone and still disqualifies a placeholder. It skips the noun "clave" and still reports the adjective. FMT-05, ORT-02, FMT-01, EST-09 and EST-06 are off in doc and on in a cover letter. It also covers the human texts of the doc set and `--genre doc` on the CLI.
- `genre-threshold.test.ts`: each profile's experimental flag against the labelled set and the D3 threshold, and the whatsapp hold while one of its languages has under 149 human sentences.
- `whatsapp-real-chat.test.ts`: the MultiWOZ sentences the whatsapp profile used to report. SIN-EN-06 and SIN-EN-01 off in whatsapp and reported in a cover letter; EST-07 leaving routes between named places and trips alone in every genre, and still reporting abstract ranges.
- `multiwoz-sample.test.ts`: the MultiWOZ sampler's seeded order, its stop at the sentence count, one turn per dialogue, and the replacement of venues, towns, streets, phone numbers, postcodes and car makes.
- `cli-config.test.ts`: the CLI in temporary folders. Discovery in the folder, in a parent and not past `.git`; `--config` and `--no-config`; the same bytes with an empty config in text, JSON and SARIF; exit 2 with the key path. Flags over config; per-glob language; `ignore`; a custom rule and a suppressed finding in text, `--json` and `--sarif`; `--list-rules` with and without a config.
- `security-line-time.test.ts`: the CPU time of the rules' patterns and Markdown mode on one hostile line, such as a run of 60,000 spaces or 80,000 brackets, and what each of them still reads.
- `security-document-time.test.ts`: the CPU time of `lint()` and `toSarif()` on documents of 100 to 600 KB made of emoji, short paragraphs, code spans, comments or directives; a text report of 130,000 findings; sentences next to code, SARIF columns and nested directives unchanged.
- `security-splitter-time.test.ts`: the CPU time of the sentence splitter on a long word before 300 short periods, and the abbreviations, initials and letter names it still reads.
- `security-output.test.ts`: no control character and no workflow command on stdout or stderr, whether it comes from the text, a file name, a custom rule or a broken config, in the three formats; the action's script with workflow commands stopped and started again.
- `security-evasion.test.ts`: comments, fences and inline code that GitHub shows as text are linted, and the ones it hides are not; `**` in a glob matches a line break in a file name.
- `behaviour-limits.test.ts`: the limits this README states, at the number and one past it (a quotation of 80 characters, a sentence of 35 or 40 words, one anchor per 35 words, a rhythm variation of 0.25). A score that stops at 0. A missing ¡, a raya glued between two words or left open. FMT-04 in a region that disables it, custom ids that only start like one, and a pattern that can match the empty string.
- `behaviour-cli.test.ts`: exit 2 on an unknown option with nothing on stdout; a file outside the config folder, which gets the top-level settings and never an override or an `ignore`; the fingerprints of two equal findings when the first is suppressed; the action failing when one pattern of several matches no file.

## Benchmarks

```sh
npm run bench            # every bench of the repository; writes reports/bench/result.json
npm run bench:compare    # compares the run with test/bench/baseline.json; exit 1 on a regression beyond 50%
```

| Bench | One iteration | Median |
| --- | --- | --- |
| `slop-lint/lint-long-en` | `lint` of an English document of about 29,000 characters | 17.92 ms |
| `slop-lint/lint-long-es` | `lint` of a Spanish document of about 32,000 characters | 13.67 ms |

Measured on 2026-11-14 with Node 24.22.1 on 4 cores of a shared cloud container (Intel Xeon at 2.30 GHz). The milliseconds are that machine's on that day; [`test/bench/README.md`](../test/bench/README.md) explains how a run is compared with the baseline on another machine, and the limits of that comparison.

`test/lint.bench.ts` builds each document by repeating the "before" cover letter of the fixtures 40 times, so every repetition has findings and reporting them is part of the time. It lints as plain text; Markdown mode adds the masking pass and is not benched.

## The section 15 letters

The report ends with three pairs of cover letters for one fictional candidate, Lucía Ferreyra, a data analyst in Rosario. She applies to three companies, one per variety: a fintech (Rioplatense Spanish), a regional distributor (neutral Spanish) and a US analytics firm hiring remotely (English). The "before" letter of each pair is what a model writes with no instructions; the "after" letter is the rewrite that passes the rubric. They are the fixtures, with two changes. Every company is renamed to one of Microsoft's sample names (Woodgrove Pagos, Distribuidora Fabrikam, Northwind Analytics, and Contoso Agro as her employer), so no name can belong to a real business. The contact lines keep only an example.com address.

The report scored each letter by hand on its 100-point rubric (section 15.4). Its slop dimension is out of 15, the same scale as the linter's score. The findings and linter scores come from running `node slop-lint/cli.ts` on each letter on 2026-12-22:

| letter | findings | linter score | report's slop score | tier 1 |
|---|---|---|---|---|
| Rioplatense, before | 19 (12 level 1) | 0/15 | 0 | fails |
| Rioplatense, after | 0 | 15/15 | 14 | passes |
| Neutral, before | 5 (2 level 1) | 5.5/15 | 2 | fails |
| Neutral, after | 0 | 15/15 | 14 | passes |
| English, before | 11 (5 level 1) | 0/15 | 0 | fails |
| English, after | 1 (EST-08, level 2) | 13.5/15 | 14 | passes |

The linter is more lenient on the neutral "before" letter because two of its failures, "inglés avanzado" against a B2 CV and "amplios conocimientos", need the CV. The report takes a point off each "after" letter for things a regex cannot see, such as the slight generalization in "las tres cosas son mi trabajo diario".

The report annotates the failures of each "before" letter. For the Rioplatense one it lists twelve, and the linter catches nine:

- the template phrases (LEX-01, eight hits, where the report counts six)
- the negative parallelism (EST-01)
- the inflated "más de cuatro años", as a candidate for the judge (ESP-01)
- the "logrando" tail (EST-08)
- the self-assessment adjectives (ESP-04)
- the chained possessives (SIN-11)
- the flattery (RET-01)
- the summary closer (EST-05)
- the "posición" calque (REG-02)

It misses three. The report reads "mi experiencia, mi compromiso y mi pasión" as an abstract triad (EST-03); the suffix-based pattern cannot see it through the possessives, and SIN-11 flags the phrase instead. The formal "usted" in reply to a posting that uses "vos" (REG-03) and the silence about dbt, a requirement the candidate lacks (CAR-02), both need the job posting, which the linter does not receive. In the neutral letter, the inflated "inglés avanzado" (the CV says B2) and the unsupported "amplios conocimientos" need the CV, and the closing without a request needs the judge.

## Rules

Generated with `node slop-lint/scripts/rules-table.ts`. A test checks that every rule id in the catalog appears here. Evidence tags are the report's: MEDIDO (measured, primary source), NORMA (normative reference), REPORTADO (press, blogs, unaudited surveys), CONSENSO (common editorial practice), SÍNTESIS (the researcher's own conclusion).

| id | rule | lang | level | severity | budget | kind | evidence | source |
|---|---|---|---|---|---|---|---|---|
| LEX-01 | Tier 1 phrases (Spanish) | es | 1 | high | 0 | pattern | SÍNTESIS | Section 12, Spanish Tier 1 list |
| LEX-02 | Tier 2 vocabulary (Spanish) | es | 2 | medium | Tier 2: 2, no repeats | pattern | SÍNTESIS | Section 12, Spanish Tier 2; Spanish analogues of Kobak et al. 2025 |
| LEX-03 | Tier 1 phrases (English) | en | 1 | high | 0 | pattern | MEDIDO, CONSENSO | Kobak et al. 2025, Science Advances (arxiv.org/pdf/2406.07016); section 12, English Tier 1 |
| LEX-04 | Tier 2 vocabulary (English) | en | 2 | medium; low for "this matters", "why X matters" | Tier 2: 2, no repeats | pattern | MEDIDO; REPORTADO for "this matters", "why X matters" | Liang et al. 2024, ICML (arxiv.org/html/2403.07183v2); Kobak et al. 2025; Graphite, 1 October 2026, via Metatalks: "this matters" and "why X matters" in Claude Opus 5.5 (commercial source) |
| LEX-05 | Intensifiers | both | 2 | low | 1 | pattern | SÍNTESIS | Section 3 audit of the earlier rule set |
| LEX-06 | Self-proclaimed honesty or humility | both | 1 | high | 0 | pattern | CONSENSO | Section 3 audit; section 12 |
| LEX-07 | Tier 3 context words (Spanish) | es | 3 | medium | anchor, else Tier 2 | pattern | SÍNTESIS | Section 12, Tier 3 decision rule |
| LEX-08 | Tier 3 context words (English) | en | 3 | medium | anchor, else Tier 2 | pattern | SÍNTESIS | Section 12, Tier 3 decision rule |
| ESP-01 | Inflated quantity (candidate for the judge) | both | 2 | medium | 0 | pattern | SÍNTESIS | Section 1.4; rubric disqualifiers, section 10 |
| ESP-04 | Self-assessment without proof | both | 1 | high | 0 | pattern | CONSENSO | Sections 1.4 and 13.1 |
| EST-01 | Negative parallelism | both | 1 | high | 0 | pattern | REPORTADO | Wikipedia, Signs of AI writing (en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) |
| EST-02 | "Not only... but also" | both | 2 | medium | 0 | pattern | REPORTADO | Wikipedia, Signs of AI writing (en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) |
| EST-03 | Abstract triad | both | 2 | medium | 1 | pattern | CONSENSO, SÍNTESIS | Wikipedia talk, Signs of AI writing, Archive 4 |
| EST-04 | Throat-clearing opener | both | 1 | high | 0 | pattern | CONSENSO | Sections 1.1 and 4.2 |
| EST-05 | Summary closer | both | 1 | high | 0 | pattern | REPORTADO | erkansaka.net summary of Wikipedia, Signs of AI writing |
| EST-07 | False range | both | 2 | low | 0 | pattern | REPORTADO | Wikipedia, Signs of AI writing (en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) |
| EST-08 | Participle tail | both | 2 | medium | 0 | pattern | NORMA, SÍNTESIS | NGLE (RAE/ASALE) on the gerund of posteriority; section 5.1 |
| EST-09 | Process narration | both | 2 | medium | 0 | pattern | REPORTADO | Wikipedia talk, Signs of AI writing, Archive 8 |
| RET-01 | Flattery without a fact | both | 2 | medium | 0 | pattern | SÍNTESIS | Section 4.3 |
| RET-03 | Vague attribution | both | 2 | medium | 0 | pattern | REPORTADO | Wikipedia, Signs of AI writing (en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) |
| RET-04 | Excessive hedging | both | 2 | low | 1 | pattern | CONSENSO | Section 4.3 |
| FMT-01 | Markdown in plain text | both | 1 | high | 0 | pattern | REPORTADO | Wikipedia, Signs of AI writing, October 2026 |
| FMT-02 | Emoji | both | 1 | high | 0 | pattern | CONSENSO | Section 4.4 |
| FMT-03 | Title Case (Spanish) | es | 2 | medium | 0 | pattern | NORMA | RAE, Ortografía 2010 |
| FMT-04 | Unfilled placeholder or chat residue | both | 1 | disqualify | 0 | pattern | SÍNTESIS | Sections 1.4 and 10 |
| ORT-02 | English quotes in Spanish | es | 2 | low | 0 | pattern | NORMA | RAE, Ortografía 2010 |
| ORT-03 | Dash glued between words (Spanish) | es | 2 | medium | 0 | pattern | NORMA | RAE, Diccionario panhispánico de dudas, "raya" (rae.es/dpd/raya) |
| ORT-06 | Accents removed in 2010 | es | 2 | low | 0 | pattern | NORMA | RAE, Ortografía 2010 |
| SIN-01 | Dequeísmo | es | 1 | high | 0 | pattern | NORMA | RAE, Diccionario panhispánico de dudas |
| SIN-02 | Queísmo | es | 2 | medium | 0 | pattern | NORMA | RAE, Diccionario panhispánico de dudas |
| SIN-05 | Periphrastic passive | es | 2 | low | 1 | pattern | CONSENSO | Section 1.1, item 11 |
| SIN-06 | "En base a" | es | 2 | low | 0 | pattern | NORMA | RAE, Diccionario panhispánico de dudas, "base" |
| SIN-07 | "A nivel de" without a level | es | 2 | low | 0 | pattern | NORMA | RAE, Diccionario panhispánico de dudas, "nivel" |
| SIN-08 | "El mismo" as a pronoun | es | 2 | low | 0 | pattern | NORMA | RAE, Diccionario panhispánico de dudas, "mismo" |
| SIN-11 | Chained possessives | es | 2 | low | 0 | pattern | CONSENSO, NORMA | Section 1.1, item 10 |
| REG-02 | Workplace calques (Spanish) | es | 2 | medium | 0 | pattern | CONSENSO | Section 11, item 4 |
| CAR-03 | Apologizing for a gap | both | 2 | medium | 0 | pattern | SÍNTESIS | Section 1.4, item 3 |
| SIN-EN-01 | False friends | en | 2 | medium | 0 | pattern | CONSENSO | Section 6.2 |
| SIN-EN-03 | Prepositions | en | 2 | medium | 0 | pattern | CONSENSO | Section 6.2 |
| SIN-EN-04 | Pluralized uncountables | en | 2 | medium | 0 | pattern | CONSENSO | Section 6.2 |
| SIN-EN-06 | Lowercase languages, days and months | en | 2 | low | 0 | pattern | CONSENSO | Section 6.2, SIN-EN-06 |
| ESP-02 | Anchor density | both | 2 | high | at least 1 anchor per 35 words | structural | SÍNTESIS | Section 10, specificity dimension; Galdin and Silbert 2025 |
| EST-06 | Rhetorical question as a hook | both | 2 | medium | 0 in the first half | structural | CONSENSO | Section 4.2 |
| EST-10 | Long sentence | both | 2 | medium | 35 words (en), 40 (es) | structural | MEDIDO | Anthropic, prompting guide for Claude Fable 5.1 (density) |
| EST-11 | Flat rhythm | both | 2 | low | CV at least 0.25 with 8+ sentences | structural | SÍNTESIS | Section 8.2; no validated threshold for letters exists |
| FMT-05 | Revelation colons | both | 2 | low | 2 per text | structural | REPORTADO | Wikipedia, Signs of AI writing (en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) |
| ORT-01 | Missing opening ¿ or ¡ | es | 2 | medium | 0 | structural | NORMA | RAE, Ortografía 2010 |
| ORT-04 | Unclosed or extra inciso dash (Spanish) | es | 2 | medium | 1 aside per text, all closed | structural | NORMA | RAE, Ortografía básica, la raya como signo delimitador |
| ORT-05 | Em dash density (English) | en | 2 | medium | 1 per text | structural | REPORTADO | Wikipedia, Signs of AI writing (en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing), "Overuse of em dashes (2022–September 2026)", under "Historical indicators", read on 7 December 2026 |
| REG-01 | Mixed voseo and tuteo | es | 1 | high | 0 | structural | SÍNTESIS | Section 7.3 |
| OFI-01 | Nominalization density | both | 2 | low | 1 per 12 words | structural | SÍNTESIS | Section 5, OFI-01 (actions as verbs); section 8.2, suffix approximation |
| MED-01 | Adverbs in -mente | es | 2 | low | 2 per text | structural | SÍNTESIS | Section 8.2 |

The full Tier 1 and Tier 2 lists, with each regex, are in `src/rules.ts`.

### Rules only some genres run

These rules are not in the catalog of 52, so a cover letter and a caller that passes `RULES` never run them. A genre's profile adds them (`adds` in `src/genres.ts`), and a config can name them under `ruleSettings` like any built-in rule. The same script prints this table.

| id | rule | genres | lang | level | severity | budget | kind | evidence | source |
|---|---|---|---|---|---|---|---|---|---|
| MAIL-01 | Thanks formula as the only closing | email, follow-up | en | 1 | high | 0 as the last sentence | structural | SÍNTESIS | Section 12, English Tier 1 ("thank you for your time and consideration" as the only closing line) |
| MAIL-02 | "Estimado/a" with a slash | email, follow-up | es | 2 | medium | 0 | pattern | SÍNTESIS | Section 11, item 3 (slop of generated Spanish) |
| MAIL-03 | Generic subject line | email, follow-up | both | 2 | medium | 0 | pattern | SÍNTESIS, REPORTADO | Section 11, item 8 (subject: role, name and a fact; not "Oportunidad emocionante"); for English, Tracker, "Email Subject Line Tips to Boost Recruiting Outreach" (tracker-rms.com/blog/email-subject-line), read on 4 December 2026: messages should name skills "rather than vague terms like “exciting opportunity”" |
| MAIL-04 | Stock mail formulas | email, follow-up, whatsapp | both | 2 | low | 0 | pattern | REPORTADO, SÍNTESIS | Wikipedia, Signs of AI writing, "Phrasal templates and placeholder text" ("I hope this message finds you well"), read on 17 November 2026; the other formulas: the prose-rewriter live eval of 17 November 2026, where the register-fit judge named them as the line that decided a failure |
| MAIL-05 | Marketing stock phrases | email, follow-up, whatsapp | both | 2 | low | 0 | pattern | REPORTADO, SÍNTESIS | English, read on the live pages on 4 December 2026: "take to the next level", HubSpot, "65 Examples of Corporate Business Babble" (blog.hubspot.com/marketing/business-babble-translated: "A generic phrase is used when we aren't sure what the 'next level' actually is"), and Fortune, 27 August 2016, on GetVoIP's Google Ngram list of irksome cliches, which it heads; "digital presence", Wikipedia, Signs of AI writing, "Undue emphasis on online presence" ("maintains an active / a strong digital presence", "social media presence"); "exciting opportunity", Tracker, "Email Subject Line Tips to Boost Recruiting Outreach". Spanish: the same phrases translated, with no Spanish source |
| SEG-01 | Empty follow-up opener | follow-up | both | 2 | low | 0 | pattern | REPORTADO, SÍNTESIS | Read on the live pages on 2 January 2027. English: Grammarly, "How to Write a Follow-Up Email" (grammarly.com/blog/emailing/follow-up-email: "Avoid phrases like “Just following up,” which don’t add new information or give the reader a reason to continue") and "Just Checking In"; LanguageTool on "I just wanted to follow up". Spanish: Reply.io, "Correo de seguimiento" (reply.io/es/blog/correo-de-seguimiento), whose table of empty formulas holds "Solo quería saber si viste mi correo", "Te escribo para dar seguimiento", "Retomo mi mensaje anterior" and "Hago seguimiento de mi propuesta"; Proton on "Perdón por molestar" |
| SEG-02 | Follow-up that does not say what the earlier message was about | follow-up | both | 2 | low | 0 | pattern | REPORTADO | Read on the live pages on 2 January 2027: Grammarly, "How to Write a Follow-Up Email" (grammarly.com/blog/emailing/follow-up-email: "The opening line should quickly remind the recipient what you’re referring to and why you’re reaching out"); Proton, on reminders (proton.me/es-419/business/blog/follow-up-email: "Responda en un hilo existente o dé algo de contexto en una o dos frases") |
| SEG-03 | Follow-up that copies the earlier message | follow-up | both | 2 | medium | 8 words in a row from the earlier message | structural | SÍNTESIS | Section 11, item 5, and ESP-03 in section 13.1 (no more than 8 words in a row from the job posting); applied to the earlier message |
| WA-01 | Markdown that WhatsApp does not format | whatsapp | both | 1 | high | 0 | pattern | NORMA | WhatsApp Help Center, "How to format your messages" (faq.whatsapp.com/539178204879377), read on 2 January 2027: "To bold your message, place an asterisk on both sides of the text". It documents italic, bold, strikethrough, monospace, bulleted and numbered lists, quotes and inline code, and no heading |
| WA-03 | Emoji used as bullets | whatsapp | both | 2 | medium | 0; a list is 2 lines in a row that open with an emoji, one emoji opening two of them | structural | REPORTADO | Section 4.4 (emoji as bullets among the format signs) |

## Known false positives

Each rule lists its own in `falsePositives`. The ones that matter in practice:

<!-- slop-lint-disable-next-line -->
- EST-08 flags gerunds of simultaneous manner ("Trabajé en Rosario, viviendo en Funes") and "-ing" nouns after a past verb ("I worked on X, including Y"). That is why it is a level 2 warning.
- LEX-02 matched "clave" in "palabra clave" and "clave fiscal" until those were excluded; "dinámica" as a noun and "integral" in mathematics still match.
- FMT-03 flags three-word proper names ("Universidad Nacional Rosario"). A list of names from the CV would fix it; it is not implemented.
<!-- slop-lint-disable-next-line -->
- SIN-EN-01 flags "actually" and "eventually" used in their English sense. It is a warning for Spanish speakers, not an error.
- LEX-03 flags "unlock" and "embark" in their literal sense.
<!-- slop-lint-disable-next-line -->
- MAIL-05 flags a literal level ("take the stairs to the next level"). A level that "of" or "de" names ("the next level of support") is left alone, so "the next level of success" is a miss. It is level 2 at severity low, so it costs half a point and never fails a run.
<!-- slop-lint-disable-next-line -->
- SEG-01 flags an opener that goes on to name its topic ("Just following up on the March quote"), and SEG-02 a message whose topic comes in the next sentence. Both are level 2 at severity low. The labelled set has 12 human follow-ups, all written for it, so it cannot say how often people open that way.
- WA-01 flags `**` or a hash inside a block of three backticks over several lines, where it is code. It is level 1, so turn the rule off under `ruleSettings` for chats that carry code.
<!-- slop-lint-disable-next-line -->
- EST-07 flags literal movement ("from the office to the client").
- EST-06 flags any question in the first half of the prose, a real one too ("Hola, ¿cómo estás vos?").
- EST-05 flags "Overall," when the last fact of a letter starts with it and only one sentence follows.
<!-- slop-lint-disable-next-line -->
- FMT-04 flags a capitalized aside in brackets ("[Translated from Portuguese]") and, in plain text, a Markdown link label. With severity "disqualify", that costs the whole score, which is why the pattern is narrow.
- A quotation that opens with a straight quote and closes with one later in the same sentence is exempt even when the first mark was a typo.
- The proper-noun anchor test counts any capitalized word that is not the first in its sentence, so "English" or a capitalized job title counts as an anchor. That errs toward letting context words through.
- The Tier 2 budget and the em dash budget are set for a cover letter. They do not scale with length; lint a longer text section by section. The email, follow-up, WhatsApp and doc profiles keep those sizes until the labelled set is used to set what fits each genre. A doc is often longer than any of them, so its Tier 2 budget runs out early.

## What needs a model judge

The linter covers the mechanical part of the report's rubric (section 10). The rest needs a second model that has the CV and the posting, or a person:

- **Specificity and truth (25 points).** Whether each claim about the candidate is backed by a line of the CV. Inflated figures (ESP-01) and invented skills disqualify the letter regardless of score. The linter counts anchors (ESP-02) but cannot tell a real one from an invented one.
- **Fit to the posting (20).** Whether the heaviest requirements are addressed, whether a missing requirement is stated plainly (CAR-02), whether the register mirrors the posting (REG-03), and whether the role and company appear early (CAR-01).
- **Craft (15) and voice (10).** Mannered prose and decorative metaphor (RET-02), the main risk the report identifies for the model it targets. No regex finds "a dial worth turning".
- **The closing request (CAR-04).** Whether the letter ends by asking for something concrete.
- **Disqualifiers outside the text.** Wrong company or role name, the wrong language variety, a length over the portal's field limit (CAR-05, whose limits the report could not verify for the Argentine portals).

The report gives the human reviewer two questions for this part. The first is "Can I point, for each sentence about the candidate, to the line of the CV that proves it?" The second is "If I cover the company name, does the letter still work for another company?"

## Limits and what is not included

- The readability formulas of section 8.1 (Szigriszt-Pazos and INFLESZ for Spanish, Flesch for English) are not implemented. The report caps their weight at 2 points because they only count syllables and sentence length.
- Lexical diversity (MTLD) is not implemented; the report records it without scoring it.
- ESP-03 (copying 9 or more words of the posting) needs the posting text, and is not implemented.
- "Thank you for your time and consideration" is Tier 1 only as the sole closing line, which needs a model of the letter's structure; it is not implemented.
- Word lists age. The report tracks the marker vocabulary changing with each model generation (GPT-4, GPT-4o, GPT-5 eras). These lists come from that report, of October 2026 ([research/PROMPT.md](research/PROMPT.md)), with the widenings [CHANGELOG.md](CHANGELOG.md) lists since, and carry no version of their own. Structural rules age more slowly.
- MED-01 counts Spanish adverbs in -mente only. The report lists -ly as the English suffix but gives no threshold for it, and "only", "early", "family" and "daily" end in -ly too.
- Markdown mode covers the syntax these docs use: ATX and setext headings, lists, quotes, fenced code, GFM tables, links, images, emphasis and inline HTML. It does not recognize indented code blocks, footnotes, or the text inside a multi-line HTML block. It reads fences and comments where CommonMark does, inside lists and quotes too. A comment that opens on a line of its own in an HTML block, as after `<details>`, runs to its `-->`, because a browser reads it that way. Two readings are wider than CommonMark's. Every line that starts with a label in brackets and a colon counts as a link definition, whatever follows, and a backslash before a backtick does not stop inline code. The rules do not read the text in either.
- This is not an AI detector and should not be used as one. The report cites an average false-positive rate of 61.22% for seven detectors on human-written TOEFL essays (Liang et al. 2023). People who learned to write from templates, or in a second language, produce these same patterns. The messages talk about the quality of the text, never about who wrote it.
- The report itself is not in this repository. Only the rules implemented here are, with their sources.
