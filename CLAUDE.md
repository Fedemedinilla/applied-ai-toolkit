# Applied AI Toolkit

Libraries, tools and apps for LLM applications in production, built with Claude Code. The repository is also the maintainer's portfolio. Since 2026-12-04 every session works toward one goal: making it the clearest evidence of how he builds. Two properties hold throughout. Every model call goes through `gateway/`. Every figure a README states points to the run that measured it.

## Where to continue

- The last session's handoff is `../roadmap-2026/docs/traspaso/ACTUAL.md`. It says what that session left open and what comes next. Read it before the plan.
- Plan and status live outside this repository, in the maintainer's private roadmap: `../roadmap-2026/roadmap/toolkit-plan.md`. Section 4 is the plan by stage, section 5 lists the decisions only Federico makes, and section 3 lists what is already done. Read it next when it is checked out next to this repository. If it is not there, ask Federico.
- The current week is `../roadmap-2026/roadmap/04-semana-actual.md`. The designs behind the rewriter and slop-lint's genres are in `../roadmap-2026/salidas/disenos/`.
- The plan was written on 2026-12-04. Before calling an item pending, check it against the code, because a later pull request may have closed it.
- When an item closes, the roadmap's own `CLAUDE.md` says what to update there.

## Commands

CI runs these in `.github/workflows/ci.yml`. A change is finished when it passes all of them, not only the first two.

| Command | What it checks |
|---|---|
| `npm run check` | TypeScript in strict mode |
| `npx vitest run` | Every TypeScript test, offline |
| `node import-fences/cli.ts --config import-fences/repo.config.ts` | The import rules of this repository |
| `npm run pack:check` | The four npm packages pack as they would publish |
| `npm run build:apps`, then `npm run guard:apps` | The app builds and their Content-Security-Policy |
| `npm run test:python` | `site-check` |
| `npm run lint:docs` | slop-lint over every listed doc |
| `npm run test:php` | `wp-hardening`, which needs Composer |

## Rules and the tests that enforce them

| Rule | Enforced by |
|---|---|
| Only `gateway/` and the opt-in runner `evals/scripts/cli.ts` import `@anthropic-ai/sdk` | `import-fences/repo.config.ts:216`, run in CI and by `import-fences/test/repo.test.ts` |
| A library never imports another folder's files, and an app uses a library only through its public entry | The same config, in the same runs |
| Every doc a reader opens is on the `lint:docs` list and passes it | `npm run lint:docs` in CI |
| A `path:line` in the `lint:docs` files names a line inside a tracked file, and that line holds the backticked name right before the reference | `test/docs/line-refs.test.ts` |
| Workflows read no secrets and hold the least permissions | `agent-playbook/test/workflow-secrets.test.ts` |
| Eval cases and style data are fictional | `prose-rewriter/test/fixtures.test.ts` |
| A prompt change bumps its version | The version pins in `prose-rewriter/test/prompt.test.ts`, `drafted.test.ts` and `evals.test.ts` |

## Working agreements

No test enforces these. They are how Federico wants the work done.

- Work on a `claude/<topic>` branch, never on the default branch. Open the pull request with `gh api` (REST). In cloud sessions `gh pr` and GraphQL are blocked. Federico merges, or the Manager when Federico asks it in the Manager's chat. Each pull request recommends one of the three merge options with the reason.
- A pull request that touches 21 files or more needs Federico's OK first.
- A bug fix starts with a test that fails without it, and that test is not edited afterwards.
- One verified step per commit. The body says why, and which command verified it with its result.
- Before editing a doc, run `node slop-lint/cli.ts --lang en --format markdown <file>`. After the edit its findings must not grow.
- When code moves, re-point the `path:line` references of the READMEs by content. Take the line's text at the base commit and find it again in the new file.
- A change to a prompt or to `prose-rewriter/src/injection.ts` gets a security review against the OWASP Top 10 for LLM applications before the pull request. Each finding is fixed with a test or answered with a measurement.
- `Agency-Seeker` keeps copies of `slop-lint/src` and `gateway/src`. A change to either needs a recopy there, which the plan tracks in section 2.6.

## Live evals

- The key is `TOOLKIT_EVALS_API_KEY`. Never read, print or log it. Pass it to the process alone: `ANTHROPIC_API_KEY="$TOOLKIT_EVALS_API_KEY" node prose-rewriter/evals/cli.ts --live ...`.
- Run `--dry-run` first, then `--live` with `--max-usd` and `--monthly-cap`. Federico sets the monthly cap. The spend is in `~/.applied-ai-toolkit/eval-spend.json`.
- The exit codes are 0 pass, 1 stopped by a cap, 2 blocked, 3 usage, 4 no key and 5 inconclusive.
- A background task stops after two hours. In the run of 2026-12-01 over the 111 redaccion cases (`--cases email,follow-up,whatsapp`, three variants), every piece was recorded inside the two hours and the judges did not finish (`prose-rewriter/README.md`, "Redaccion on 111 cases"). If a run stops after its pieces, judge only the missing pairs with `judgePieces()` and its `rubrics` option over the recorded `pieces.jsonl`. Paying for the pieces again is not needed.
- A result worth keeping goes into the "Measured" section of its folder's README, with the date and the cost.

## Lessons

- A fact check that reads every word of the text as a fact also protects an injected instruction. Blank such passages before the checks read them (`blankInjected()`, `prose-rewriter/src/facts.ts`).
- A judge that fails a piece for a `[COMPLETAR: ...]` slot counts the same slot twice. Cohesion and channel-fit read a slot as filled, and `slotReport()` counts the slots apart.
- The sentence splitter joins a bracket with no period to the sentence after it. Mark the bracket, not the sentence (`injectedPassages()`).
- Measure before claiming. A regex suspected of quadratic time took 146 ms on 400,000 characters of whitespace ([pull request #47](https://github.com/Fedemedinilla/applied-ai-toolkit/pull/47), 2026-12-02).
- Run the tests after `git add`. `test/audit-scope/units.test.ts` reads the files git tracks, so a new file passes locally while it is untracked and fails in CI until it belongs to an audit unit in `test/audit-scope/units.ts`.
