---
'@fedemedinilla/import-fences': patch
---

A security review found ways to write an import that the rules did not see, and two files that could hold the check for minutes. The rules now report what the README said they reported, so **a project that passed may see new violations after this update**. Each one names an import that Node, tsc or a bundler loads. Fix it, or allow it by name in the config.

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
