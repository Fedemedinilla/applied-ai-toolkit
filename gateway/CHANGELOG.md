# @fedemedinilla/claude-gateway

## 0.3.1

### Patch Changes

- 6dffcd8: Depends on `@anthropic-ai/sdk` 1.23.0, pinned exactly, where it was 1.20.0. The code and the API of the gateway do not change, and there is nothing to migrate.

## 0.3.0

### Minor Changes

- 3ffd57c: `text` accepts client tools. Pass `tools`, run what comes back in `toolCalls`, and send the results in the next call with `assistantTurn(content)`. Each call is reserved, recorded and capped as before, and the reservation counts the tool definitions and the system prompt the API adds for them. Server tools such as web search are refused, because they bill per use and a reservation could not bound them. `TextResult` has a new field, `toolCalls`, which is empty when the model finished.
- 7bd667a: The package now ships `sql/schema.sql` and `sql/upgrade.sql`. Before, they had to be copied from the repository, which could give you the SQL of another version than the one installed. Now both come from the same release, under `node_modules/@fedemedinilla/claude-gateway/sql/`.
- b2173e1: `sql/schema.sql` and `sql/upgrade.sql` now close the gateway's tables and functions to `anon` and `authenticated`. In a Supabase project, default privileges can grant both roles every new table and function of `public`, and the publishable key in the browser resolves to `anon`. The files revoked from `PUBLIC` only, which leaves those grants in place, so whoever opened the application could raise the caps, load a cheaper price, erase the counted spend or read every user's rows.
  
  If your ledger lives in a Supabase project, run the current `upgrade.sql` again. From this release it ships in the package, under `sql/`. That includes a database where you already ran it for 0.2.0.
  
  - **What it takes.** Every privilege of `anon` and `authenticated` on the five tables, and EXECUTE on the three functions. If you granted either role something on purpose, such as a SELECT that shows users their own rows, grant it again after the run. `service_role` keeps its grants.
  - **If `app_role` is one of the two.** With `anon` the run now fails, because anyone who opens the application could read the ledger and fill the month. With `authenticated` it warns, and the role keeps its reads and its INSERT, so anyone with an account can still do both. Give the gateway a role of its own.
  - **What now fails the run.** The last check also finds a write the application role holds on some columns only, or through a role it has to SET ROLE to. It also finds anything `anon` or `authenticated` can still do through a grant another role made. A database with such a leftover grant passed before. Now the run stops, changes nothing and names the grant; revoke it and run again.
  - **If the gateway connects as `postgres`.** Where that role belongs to `service_role`, the run refuses it as `app_role`, as it did before, and changes nothing. Create a role for the gateway, run `upgrade.sql` with it as `app_role`, give it the grants at the end of `schema.sql` and move the connection to it. Until then, run this as `postgres` to close the tables to the browser. It works on a database of any version, and the functions fail for a role that cannot use the tables:
  
    ```sql
    revoke all on table public.model_prices, public.llm_global_caps, public.llm_task_config, public.llm_account_caps, public.llm_usage from anon, authenticated;
    ```
  
  On a PostgreSQL without those two roles, the files take no other grant than before.

### Patch Changes

- 25d1a9a: Fixes from the security audit of 2026-12-22. No exported name, type or error code changes. Four paths let a call count in the caps at less than it can have cost, or left it with no closing row:
  
  - **A stream cut after a fallback started midway** counted at the fallback model's price alone. When that model is cheaper, the first attempt fell out of the caps. The incomplete row and its span now leave `modelResponded` null, and the caps count the call at the highest price. That covers one attempt. If both are billed, the second can still go over the bound, as the README's Limits say.
  - **A 200 with no readable message** closed at zero cost when the first event of a stream did not parse, or was an `error` event with no type of the API. A non-streaming body that is not a message, such as a proxy's HTML page, threw a raw `TypeError` and left the reservation open. All of them now throw an `ApiError` whose `usageId` names an incomplete row at its worst case. An error the API names before any message still counts as not billed.
  - **A route lost after the request was sent** (`read EHOSTUNREACH` and the like) was taken for a connection that never opened and closed at zero cost. It now counts as a cut.
  - **Text in a replayed `tool_use` input that looks like an attachment** (`type: 'base64'`, with or without a `source` around it) was left out of the input estimate. It now weighs its bytes. An `image` or `document` object inside such an input no longer counts as an attachment, so a request with no other attachment must drop its `attachmentTokenBound`.
  
  Two paths let data out:
  
  - **Model output could reach the console or the error** when a 200 did not parse. The client now gives the SDK a logger that prints only the first argument of each line. A non-streaming body labelled JSON that does not parse used to throw a raw `SyntaxError` with part of the body in its message. It now throws an `ApiError` with code `sdk_error`, and an incomplete row closes the call. If your code catches that `SyntaxError`, catch the `ApiError` instead.
  - **The SDK sent trace headers to the API.** In an application with OpenTelemetry, it added the application's `traceparent` and `baggage` to each request, and its variables could not turn that off. It no longer adds them. An instrumentation of `fetch` or undici in your application works below the SDK and can still add them, so tell it to skip the API's host. If you relied on them to link a proxy's spans to yours, that link is gone.
  
  After upgrading, a call cut in one of these ways holds more of a cap than before. Lowering `max_tokens` for the task is the lever if that refuses calls you want.

## 0.2.0

### Minor Changes

- 9108274: Three fixes from the security audit of 2026-12-13. The minor release rests on the SQL change. `usage_for_caps` and `reserve_usage` take a new parameter, and a database created from an older `schema.sql` fails every call until it runs `sql/upgrade.sql`. The change to `cause` is a runtime change only. Its type is still `unknown`, and `RedactedCause` is not exported from the package entry.
  
  - **An `ApiError` no longer carries the SDK's error as its `cause`.** That error holds the API's own message, which can quote the request, and `console.error`, `util.inspect` and error trackers print the whole cause chain. The cause is now a `RedactedCause`, a copy that keeps the class name and code of each error down the chain, five levels at most, with none of their messages and no stack frames. When the closing ledger row also failed, the cause is an `AggregateError` of that copy and the `RecordError`. A call cut before it was sent keeps its abort reason or the store's error, since nothing reached the API.
  - **A registered model with no price in force counts at its list price.** An open reservation, or a row left without a cost, was bounded at the highest price in force. A registered model whose price was not loaded can still answer, as the model a call config names or as a server-side fallback, and it counted at a cheaper model's rates. The bound now takes the highest of the prices in force and the list prices of registered models that have none. A gateway given `models` sends its registry's list prices with every totals and reserve call, in the new optional field `UsageWindows.listPrices`. A call without them gets the store's own, by default the built-in entries. `createMemoryStores` takes `models` to set its own, and the Postgres functions `usage_for_caps` and `reserve_usage` take the list prices as a new last parameter, `p_list_prices jsonb`. A custom `UsageStore` has to read `listPrices`, or it counts such a model at the prices in force alone.
  - **A reservation values its estimated input at the dearest input rate.** The gateway marks every system block for the 5-minute cache, and a caller's breakpoint can ask for 1 hour. Those tokens bill as cache writes, at 1.25x and 2x the input price in the built-in entries. The estimate now takes the highest of the input, 5-minute and 1-hour cache-write prices. So does the incomplete row of a call cut before `message_start`, whose input was never measured. `CallSpan.reservedUsd` follows both changes to the bound.
  
  Upgrading from 0.1.x:
  
  1. Code that read the `cause` of an `ApiError` finds the status, the error type and the request id in the `ApiError`'s own `status`, `apiType` and `requestId`, next to `code` and `retryAfterSec`. The API's message is gone, and so is the rest of its error body. No field carries them. Of the body only the error type is left, in `apiType`. The cause keeps each error's class name and code, as `originalName` and `code`.
  2. A Postgres database created from an older `schema.sql` runs `sql/upgrade.sql` from the repository once, with `psql`, as the role that ran `schema.sql`, which owns the two functions. The application role goes in `-v app_role=<role>`. Without it the script stops before it changes anything. In one transaction it adds each `*_positive` check that is missing, and a zero or negative value already in a table stops the run. It creates `usage_for_caps` and `reserve_usage` with the new signature, gives each role that could run an old one the same grant on the new one, and drops the old ones. It takes from the application role every write but INSERT on `llm_usage`, and it fails if a write survives. On any error nothing changes. Adding a check locks its table until the commit, so run it when traffic is low. Until it runs, the adapter's totals query fails with error 42883 before any request goes out. The in-memory stores need no step.
  3. Reservations are larger, so fewer calls fit under a cap at the same time. A call is never checked against its own reservation. Rows left without a cost can count for more as well. That is the incomplete row of a call cut before `message_start`, and any row with no price of its own, which takes the bound's highest price. These rows stay in the caps' windows, so each one leaves less room for later calls, even calls made one at a time. In the toolkit's Caja app, which loads only Sonnet's price, a US$2 cap admitted 69 open calls of the same request on 0.1.x and admits 11, measured offline against a fake API. Lowering `max_tokens` for the task is the lever.
  
  The README also corrects what was out of date. The SDK pin is 1.14.0, not 1.1.0. The notes that named SDK 1.1.0 alone now say what holds on 1.14.0. Since SDK 1.7, for one, the SDK's schema helper keeps `enum` but drops the `type` beside it. `npm run pack:check` typechecks a consumer with TypeScript 6.0.3, not 5.9. CI runs `sql/test.sql`, `sql/race.sh` and `sql/upgrade-test.sh` on PostgreSQL 16.16 when a change touches `gateway/sql/` or the CI files. The README had called `sql/race.sh` a script that CI does not run. The reservation of the tests' request is about US$0.82.

### Patch Changes

- 7de63cf: Depends on `@anthropic-ai/sdk` 1.17.0, pinned exactly, where it was 1.14.0. Since 1.17.0 the SDK sends a non-streaming request again when the connection drops while the response body is read. The gateway builds its client with `maxRetries: 0`, so a cut response is still sent once and recorded as an incomplete row at its worst case. A dropped connection now reaches the gateway as an `APIConnectionError` rather than a `TypeError`, and both map to the code `connection`. The README names the new pin.

## 0.1.1

### Patch Changes

- f547585: First release built and published from CI, with npm provenance. No code change.
