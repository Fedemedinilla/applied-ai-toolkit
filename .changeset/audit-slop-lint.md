---
"@fedemedinilla/slop-lint": patch
---

README corrections from the audit of 2026-12-13, with no code change. The `doc` genre changes eight rules, not six. `--genre auto` lints 120 of 174 labelled texts as their true genre, where the README said 170. Five golden files pin the output with no config file, not three. An exempt quotation is at most 80 characters long, quote marks included. The test count is dated, 733 tests in 31 files on 2026-12-13 where it said 618 in 19, and the list of test files adds `negative-parallelism.test.ts` and `transitions.test.ts`. The long Spanish bench document is about 32,000 characters, not 33,000. The word lists carry no version of their own: they come from the report of October 2026, with the widenings this changelog lists since.
