# @fedemedinilla/import-fences

## 0.2.0

### Minor Changes

- e0f77da: A file that TypeScript cannot parse now fails the run, with the new id `unparsed-file` at its first syntax error. Before, the checker read as far as the parser could guess and said nothing, so an import after an unclosed template passed every rule. **A project that passed may see new violations after this update.**
  
  - It covers every file a rule reads, in the group or reached by the walk of `forbidden-import`, once per file. The imports the parser did read are still reported.
  - A type error does not count, and neither does a type annotation in a `.js` file, or an imported file that is not code, such as a `.css`.
  - Valid code that TypeScript 6.0.3 has no syntax for fails too, such as Flow's own forms or `import source x from './x.wasm'`. Leave that file out of the group. There is no option to turn the report off.
  - `RuleId` has one more value, and the SARIF log lists one more rule, after the others. A `switch` over `RuleId` that covers every case needs the new one.

## 0.1.3

### Patch Changes

- 76af8ab: A security review found ways to write an import that the rules did not see, and two files that could hold the check for minutes. The rules now report what the README said they reported, so **a project that passed may see new violations after this update**. Each one names an import that Node, tsc or a bundler loads. Fix it, or allow it by name in the config.
  
  What is reported now:
  
  - Imports behind a type assertion, such as `import('sdk' as string)`, `(require as any)('sdk')`, `new (URL as any)(x, import.meta.url)` and `(import.meta as any).glob()`, and the calls `import.defer()` and `import.source()`.
  - `new URL(x, import.meta.url)` read as a URL: `new URL('server/db.ts', import.meta.url)` without `./`, a percent-encoded path, a worker named `./worker.js` for `worker.ts`, and a package (`new URL('sdk/worker.js', import.meta.url)`).
  - A package loaded by the path of its file (`../node_modules/sdk/index.js`) or with a query (`sdk?url`), a path that starts at a package and climbs out of it, `//server/db.ts`, and a path that only `require()` reads as such (`./ok.ts#/../../server/db.cjs`).
  - Every file, when several answer to one specifier. With `x.ts` next to `x.js`, a project that keeps compiled output beside its sources has both read, and `./x` reads `x.ts` and `x/index.ts` when both exist. Write `./x.ts` to name one.
  - `no-reexport`: a value that leaves through a type assertion, a class expression, `await import()` or a chain such as `module.exports = exports = Client`.
  - Sources saved as UTF-16, and files whose name holds a line break.
  - `NODE_BUILTINS` holds the 14 built-ins that start with `_`, such as `_http_client`, which Node still loads.
  
  What changes besides:
  
  - An installed package imported with a query (`pkg?raw`) is no longer reported as unresolved.
  - The text report prints control characters of a specifier or a file name as `\u001b`, a path that starts with `::` with `./` before it, and `##[` as `##\u005b`, so none of them can write a workflow command to the job log.
  - A percent-encoded import (`./my%20file.ts`) is resolved as Node does, and no longer reported as unresolved.
  - The action stops with exit code 2 when `sarif-file`, or a folder of its path inside the workspace, is a symbolic link.
  - A specifier full of `#` and a long chain of aliases in reverse order take time in proportion to their size. Before, on 2026-12-22, `test/security-specifier-spelling.test.ts` took 9 seconds of CPU for 100,000 `#`, and `test/security-reexports.test.ts` took 11 for 3,000 aliases.
  
  No exported name, type or option changes.

## 0.1.2

### Patch Changes

- 9108274: README corrections from the audit of 2026-12-13, with no code change. The list of the repository's `ANTHROPIC_API_KEY` readers names all ten that the `single-reader` rule allows, adding `prose-rewriter/cli.ts`, `prose-rewriter/evals/cli.ts` and the rewriter app's `server/env.ts`. `LIBRARY_USES` has a third entry, the diff-scoped audit in `test/audit-scope/`, which uses `import-fences/src/index.ts`. The "about 600 files in November 2026" and the undated "about one second" give way to a run of 2026-12-13, which checked 744 files with 41 rules. Ten timed runs took 2.0 to 2.8 seconds of wall time each in a cloud container with 4 CPUs.

## 0.1.1

### Patch Changes

- f547585: First release built and published from CI, with npm provenance. No code change.
