---
'@fedemedinilla/slop-lint': minor
---

The CLI accepts `--`. Every argument after it is a file, so `slop-lint --lang en -- *.md` lints a file named `--config=notes.md` instead of reading it as an option. `-` after it is still standard input. Before, `--` was an unknown option and the run ended with exit code 2. The action and the API do not change.
