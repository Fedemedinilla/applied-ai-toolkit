---
"@fedemedinilla/claude-gateway": patch
---

When `reserve` cannot confirm a reservation after its retry, the gateway tries once to close it with a zero-usage row. If the first attempt had reached the store with only its response lost, the row no longer stays open at its worst case, and `ReservationError.closed` is true. If the row never landed, the store refuses the closing row on `llm_usage_replaces_fkey` and nothing is written.
