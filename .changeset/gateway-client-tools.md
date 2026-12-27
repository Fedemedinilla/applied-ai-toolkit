---
'@fedemedinilla/claude-gateway': minor
---

`text` accepts client tools. Pass `tools`, run what comes back in `toolCalls`, and send the results in the next call with `assistantTurn(content)`. Each call is reserved, recorded and capped as before, and the reservation counts the tool definitions and the system prompt the API adds for them. Server tools such as web search are refused, because they bill per use and a reservation could not bound them. `TextResult` has a new field, `toolCalls`, which is empty when the model finished.
