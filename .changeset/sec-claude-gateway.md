---
'@fedemedinilla/claude-gateway': patch
---

Fixes from the security audit of 2026-12-22. No exported name, type or error code changes. Four paths let a call count in the caps at less than it can have cost, or left it with no closing row:

- **A stream cut after a fallback started midway** counted at the fallback model's price alone. When that model is cheaper, the first attempt fell out of the caps. The incomplete row and its span now leave `modelResponded` null, and the caps count the call at the highest price. That covers one attempt. If both are billed, the second can still go over the bound, as the README's Limits say.
- **A 200 with no readable message** closed at zero cost when the first event of a stream did not parse, or was an `error` event with no type of the API. A non-streaming body that is not a message, such as a proxy's HTML page, threw a raw `TypeError` and left the reservation open. All of them now throw an `ApiError` whose `usageId` names an incomplete row at its worst case. An error the API names before any message still counts as not billed.
- **A route lost after the request was sent** (`read EHOSTUNREACH` and the like) was taken for a connection that never opened and closed at zero cost. It now counts as a cut.
- **Text in a replayed `tool_use` input that looks like an attachment** (`type: 'base64'`, with or without a `source` around it) was left out of the input estimate. It now weighs its bytes. An `image` or `document` object inside such an input no longer counts as an attachment, so a request with no other attachment must drop its `attachmentTokenBound`.

Two paths let data out:

- **Model output could reach the console or the error** when a 200 did not parse. The client now gives the SDK a logger that prints only the first argument of each line. A non-streaming body labelled JSON that does not parse used to throw a raw `SyntaxError` with part of the body in its message. It now throws an `ApiError` with code `sdk_error`, and an incomplete row closes the call. If your code catches that `SyntaxError`, catch the `ApiError` instead.
- **The SDK sent trace headers to the API.** In an application with OpenTelemetry, it added the application's `traceparent` and `baggage` to each request, and its variables could not turn that off. It no longer adds them. An instrumentation of `fetch` or undici in your application works below the SDK and can still add them, so tell it to skip the API's host. If you relied on them to link a proxy's spans to yours, that link is gone.

After upgrading, a call cut in one of these ways holds more of a cap than before. Lowering `max_tokens` for the task is the lever if that refuses calls you want.
