---
'@fedemedinilla/import-fences': minor
---

A file that TypeScript cannot parse now fails the run, with the new id `unparsed-file` at its first syntax error. Before, the checker read as far as the parser could guess and said nothing, so an import after an unclosed template passed every rule. **A project that passed may see new violations after this update.**

- It covers every file a rule reads, in the group or reached by the walk of `forbidden-import`, once per file. The imports the parser did read are still reported.
- A type error does not count, and neither does a type annotation in a `.js` file, or an imported file that is not code, such as a `.css`.
- Valid code that TypeScript 6.0.3 has no syntax for fails too, such as Flow's own forms or `import source x from './x.wasm'`. Leave that file out of the group. There is no option to turn the report off.
- `RuleId` has one more value, and the SARIF log lists one more rule, after the others. A `switch` over `RuleId` that covers every case needs the new one.
