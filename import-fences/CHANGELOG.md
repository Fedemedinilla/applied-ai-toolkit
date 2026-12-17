# @fedemedinilla/import-fences

## 0.1.2

### Patch Changes

- 9108274: README corrections from the audit of 2026-12-13, with no code change. The list of the repository's `ANTHROPIC_API_KEY` readers names all ten that the `single-reader` rule allows, adding `prose-rewriter/cli.ts`, `prose-rewriter/evals/cli.ts` and the rewriter app's `server/env.ts`. `LIBRARY_USES` has a third entry, the diff-scoped audit in `test/audit-scope/`, which uses `import-fences/src/index.ts`. The "about 600 files in November 2026" and the undated "about one second" give way to a run of 2026-12-13, which checked 744 files with 41 rules. Ten timed runs took 2.0 to 2.8 seconds of wall time each in a cloud container with 4 CPUs.

## 0.1.1

### Patch Changes

- f547585: First release built and published from CI, with npm provenance. No code change.
