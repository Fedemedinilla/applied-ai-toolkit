---
'@fedemedinilla/slop-lint': minor
---

Three rules that only some genres run. WA-01 (`whatsapp`) reports Markdown that WhatsApp does not format, `**bold**` and `# heading`, at level 1, so a chat message with either now fails the run. SEG-01 (`follow-up`) reports an empty opener, such as "just following up" or "solo quería saber si viste mi correo", and SEG-02 (`follow-up`) reports "my previous email" with no word on what it was about. Both are level 2 at severity low, so they never fail a run. A config can turn each off under `ruleSettings`. The other genres, the cover letter among them, do not change.
