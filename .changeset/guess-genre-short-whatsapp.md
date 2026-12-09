---
"@fedemedinilla/slop-lint": minor
---

`guessGenre()` reads a short text with no greeting, sign-off or subject line as `whatsapp` with low confidence, where it used to say `cover-letter`. `--genre auto` lints a low whatsapp guess as whatsapp and says on stderr that it is unsure; any other low guess still falls back to a cover letter. The rule lives in the new `autoGenre()`. On the labelled set, `auto` now lints 120 of 170 texts as their true genre, up from 28. `guessGenre()` never picks `doc`, so a document still needs `--genre doc`.
