---
'@fedemedinilla/claude-gateway': patch
---

Fixes from the security audit of 2026-12-22. No exported name, type or error code changes. Four paths let a call count in the caps at less than it can have cost:

- **A stream cut after a fallback started midway** counted at the fallback model's price alone. When that model is cheaper, the first attempt fell out of the caps. The incomplete row and its span now leave `modelResponded` null, and the caps count the call at the highest price.
- **A 200 the SDK cannot read** closed at zero cost when the first event of the stream did not parse. It is now an incomplete row at its worst case, and `ApiError.usageId` names it.
- **A route lost after the request was sent** (`read EHOSTUNREACH` and the like) was taken for a connection that never opened and closed at zero cost. It now counts as a cut.
- **Text labelled `type: 'base64'` outside a `source`**, such as in a replayed `tool_use` input, was left out of the input estimate. It now weighs its bytes.

Two paths let data out:

- **Model output could reach the console or the error** when a 200 did not parse. The client now gives the SDK a logger that prints only the first argument of each line. A non-streaming body that is not JSON used to throw a raw `SyntaxError` with part of the body in its message. It now throws an `ApiError` with code `sdk_error`, and an incomplete row closes the call. If your code catches that `SyntaxError`, catch the `ApiError` instead.
- **Trace headers went to the API.** In an application with OpenTelemetry, each request carried its `traceparent` and `baggage`, and the SDK's variables could not turn that off. Requests no longer carry them. If you relied on them to link a proxy's spans to yours, that link is gone.

After upgrading, a call cut in one of these ways holds more of a cap than before. Lowering `max_tokens` for the task is the lever if that refuses calls you want.
