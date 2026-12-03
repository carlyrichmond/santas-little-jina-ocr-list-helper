# Testing

## Philosophy

JinaBells is a demo app. Its value is showing `document_extraction` with jina-ocr-v1 working end to end, so testing effort goes where a bug would be most embarrassing or most expensive, not where it is easiest to raise a coverage number.

1. **Test behavior at the boundaries, not implementation.** Tests call exported functions, route handlers and rendered components. They assert on responses, stored documents and what the user sees.
2. **Spend effort by risk.** In order: the OCR contract with Elasticsearch, the claim logic that stops duplicate paid OCR runs, the HTTP boundary (size limits, validation, content types), then UI interactions.
3. **Mock only at the edge.** The Elasticsearch client, `EventSource` and `fetch` are faked. Our own modules are mocked only to isolate the layer under test (route tests mock `lib/lists` and `lib/ocr`, and `lib/lists` tests mock the client).
4. **Mocks can't tell us what the cluster does.** The `document_extraction` request body and stream shape in `lib/ocr.ts` were first guessed, and the guess was wrong: the endpoint rejected it with `failed to parse field [input]`. Unit tests only prove the code agrees with what we believe the shape is. The opt-in integration test is what checks it against the real endpoint.
5. **Skip what isn't ours.** No tests for Next.js framework code (`layout`, `manifest`, pages) or trivial presentational components.

## The pyramid

| Layer | Where | Runs by default | What it covers |
|---|---|---|---|
| Unit | `lib/*.test.ts` | Yes | `lib/ocr.ts` (request body, SSE parsing including the BOM, delta extraction, streaming), `lib/lists.ts` (create with its photo in the same document, the allowlist that keeps the photo and the embedding out of the API, reading the photo on its own, claim, release, update, `recentLists`, `searchLists` (the exact request for the All lists page: the case-insensitive `wildcard` on `*text*` with `*`, `?` and `\` escaped by `escapeWildcard`, the status filter as a `post_filter` and never in the query, `from` and `size` of 20, the `created_at` sort, `track_total_hits`, the filters and global aggregations, and the response read with `hits.total` as a number or an object and with missing aggregations), `confirmList(id, expectedText)` for every result kind with its exact guarded update (including `changed` on any difference in the text, the order of the checks (`not_ready`, then `changed`, then `already_confirmed`, so a stale tab is never told its text is confirmed), and the re-read on a 409 in all four outcomes), and `saveTranscript`, the scripted edit that un-confirms and drops the embedding, with the text passed as a parameter), `lib/validation.ts` (including that an upload's base64 is well formed and starts like the type it claims, so HTML sent as `image/png` is refused), `lib/request.ts` (the capped body reader: it counts bytes, stops and cancels at the cap, and handles a character split across chunks), `lib/list-params.ts` (the All lists URL parameters: defaults, trimming, the 100-character cap, unknown filters, page clamped to 1..500, repeated parameters, and `listsHref` leaving out defaults and encoding the search), `lib/image.ts` (sizing), `lib/es.ts` (client setup, defaults), `lib/es-errors.ts` (not-found detection and root-cause messages, shared by the app and the scripts), and the logic extracted from the scripts: `lib/confirm.ts` (Y/N answers), `lib/cleanup.ts` (which endpoints are deletable), `lib/setup.ts` (version check, exit-code rule, `endpointAction`, `endpointResultName`, `requiredResults`, which makes the embedding endpoint blocking, and `missingListFields`, whose warning cannot block the run), and the `ConfirmListBody` schema in `lib/validation.ts` |
| Route handler | `tests/api/*.test.ts` | Yes | Every route under `app/api/lists`, including `POST /api/lists/[id]/confirm` (the required body and its 400s, every status and body, the 502 that never leaks the real error) and PATCH's 502 for any Elasticsearch failure: size limits (including a chunked body with no `Content-Length`, which is cut off at the cap instead of being buffered), validation, a clean 502 that names no host from every list route when Elasticsearch fails, the `code` on each confirm 409, PATCH going through `saveTranscript` and its 400/404/409 rules, image hardening headers, and the OCR route's busy-wait, deadline, abort, empty transcript, error sanitising, and reading the photo only after winning the claim (missing photo, failed read) |
| Component | `tests/components/*.test.tsx` | Yes | `StreamingTranscript` (including the Confirm button: only for a finished unconfirmed list, "Confirming…" and disabled in flight, the POST body being the displayed text, Edit disabled and a second click ignored while confirming, the status region (empty on first render, set only by a confirm in this session, cleared by edit, save and retry, present in the editing view too), focus moving to Edit, the UTC en-GB date in several time zones, the `changed` message, a cleared error on opening the editor, nothing set after unmount, badge on success, alerts on a server or network failure, back to unconfirmed with a note after an edit, the three confirm 409s told apart by their `code` so only `changed` shows the reload screen, and a save refused with a 409 showing the server's message without the connection hint), `AllLists` (columns, the date in UTC, source, status and a failed list's reason cut at 160 characters, the search box and its hidden status field, all six filter links with counts including zero and the current one marked, links that carry the search, the three empty states, and the pager's range, links and cap), `Masthead` (the main navigation, `aria-current`, no tagline), `NewListForm`, `RecentLists` (including the View all lists link), `CameraCapture` (including saying so when a frame cannot be captured), `CopyLink`, and `prepareImage`, using jsdom, Testing Library, a fake `EventSource` and a stubbed `fetch` |
| Integration | `tests/integration/*.test.ts` | **No** (opt-in) | OCR against a real cluster, concurrent `claimList`, a list and its photo being one document that the API returns without the photo, `setup-es` idempotency, and the confirm step: embedding on confirm, idempotent re-confirm, and the embedding removed on edit |

| Browser (end to end) | `e2e/*.e2e.ts` | Separately: `npm run test:e2e` (in CI as its own job) | The built app in real browsers against a fake Elasticsearch: upload and resize, camera, streaming over a real `EventSource`, edit, confirm and un-confirm, retry, two tabs, copy link, accessibility, layout. See [Browser tests](#browser-tests) |
| Browser, live (smoke) | `e2e/live/smoke.live.ts` | **No** (opt-in) | One pass against a real cluster: upload, read, edit, confirm, and the confirmed text found by a `semantic` query |

## Running the tests

```bash
npm test                  # unit, route and component tests (no network, no .env needed)
npm run test:watch        # watch mode
npm run test:coverage     # same tests plus a coverage report
npm run test:integration  # live-cluster tests (see below)
npm run test:e2e          # browser tests against a fake Elasticsearch (see Browser tests)
npm run test:e2e:live     # one opt-in browser smoke test against your real cluster
npm run lint
npm run format:check      # Prettier
npm run typecheck         # use this, not `npx tsc`: that runs TypeScript 6 because of the lint shim in eslint.config.mjs
```

The default suite needs no Elasticsearch. Integration tests skip themselves unless you opt in, so `npm test` is safe in CI.

### CI

`.github/workflows/ci.yml` runs on every push to `main` and every pull request, on Node 22 and 24 (the supported range in `package.json`). It runs `npm ci`, lint, `format:check`, `typecheck`, the tests with coverage (so a drop below the thresholds fails the build) and `next build`. The live-cluster integration tests are not run there, because they need a cluster and credentials. A second job, "Browser tests", runs in the `mcr.microsoft.com/playwright` container image, which ships Chromium, WebKit and their system libraries, so the job makes no apt call (a slow Ubuntu mirror once failed it: see [ADR-005](architecture/adr-005-playwright-container-for-ci-browsers.md)). It runs `npm run test:e2e` against the fake Elasticsearch and uploads the Playwright report if it fails.

**When you bump `@playwright/test`, bump the image tag in `.github/workflows/ci.yml` to the same version** (for example `v1.65.1-noble`). A step in the job fails with a message naming both versions if they differ.

### Browser tests

`npm run test:e2e` builds the app into its own folder (`.next-e2e`) and starts it on port 3100, so it never touches a running `npm run dev` (port 3000, `.next`). It starts a fake Elasticsearch (`e2e/fake-es.ts`, port 9299) that answers just what the app calls: get, index, update with `if_seq_no` (so a stale write really gets a 409), the transcript-saving script, search (the queries, `post_filter`, paging, sort, `track_total_hits` and aggregations the All lists page sends, and it answers 400 for anything else it does not know, or for `from + size` over 10,000, as Elasticsearch does), and the streamed OCR call. It never reuses a server that is already running, so a leftover one cannot make the tests run an old build: if a port is taken, stop what holds it. It needs no cluster, key or network, and tests run one at a time because they share the fake's store.

Tests steer the fake through `e2e/support/fake-es-client.ts`: the OCR text and mode (`ok`, `http-error`, `stream-error`, `empty`, `chunked` with an event cut mid-line, `partial-then-error`), a delay, a failing search, get, confirm or save, and a delay on every update so two requests can both read before either writes. It reads back what was stored, the requests the app sent, the most OCR calls running at once, and how many updates were refused with a 409. The fake cannot run Painless, so it checks that the script `saveTranscript` sends still removes the embedding and clears the confirmation, and refuses it if not. That keeps "an edit removes the old vector" a check on the app, not on the fake.

Projects: `chromium` (everything), `chromium-camera` (Chromium's built-in fake camera, for `camera.e2e.ts`), and `webkit` (only `upload.e2e.ts`, because canvas, EXIF and image decoding are where Safari differs). Install the browsers once with `npx playwright install chromium webkit`.

| File | Covers |
|---|---|
| `home.e2e.ts` | The home page without console errors, recent lists and their badges ("To review", "Confirmed", "Failed", "Waiting"), confirming changing the badge on the home page, the "Elasticsearch is not set up" hint, the 404 page, the manifest, icons, bundled fonts and no requests to other origins, and the security headers (frame denial, `nosniff`, referrer and permissions policies) on every page and API response, with the camera still allowed |
| `upload.e2e.ts` | Upload through the real form, the photo beside the streamed transcript, submit gating, Retake, an undecodable file, a save error, the 2048px JPEG resize and no scaling up, a phone photo with EXIF rotation stored upright with its content the right way up (red on top, blue at the bottom), and the photo route's headers |
| `transcript.e2e.ts` | Edit, save, cancel and reload with focus returning to Edit; a failed save keeping the draft; confirm (badge, date in three time zones with no hydration errors, announcement, focus); a failed confirm; edit with the warning, un-confirming and removing the stored vector; Save and confirm; OCR failure and Try again, no text, an error half way through, a transcript in several pieces; reload mid-read never running two readings at once; copy link and its fallback |
| `all-lists.e2e.ts` | The main navigation and the current page, the View all lists link, the table (name, UTC date, source, status, newest first, the whole row opening the list), failed lists with their reason (cut at 160 characters), filter counts and filtering (zeros included, search kept), search in any case with `*`, `?` and `\` taken literally and the exact request sent, the no-match, empty-filter, no-lists and Elasticsearch-down states, 45 lists at 20 per page with the range, the search and filter kept by the pager, the redirect from a page past the end and the page-number cap, upload details and the All lists back link on the list page, the search box styled like the other inputs (height, border, room for its icon, focus ring, full width on a phone), the From column on screen with its icon at six widths from 375px to 1280px, a list stored without a created date, and the phone layout (375px, no sideways scroll) |
| `two-tabs.e2e.ts` | A stale tab cannot confirm, is told to reload and sees the new text; two simultaneous confirms both succeed with a real 409 on the second write |
| `camera.e2e.ts`, `camera-denied.e2e.ts` | Capture, retake and submit with a fake camera; the file-input fallback when the camera is refused |
| `quality.e2e.ts` | axe-core (WCAG 2 A/AA, no serious or critical violations) on every page state, including the All lists page (empty, a full page with every status and a pager, filtered, no match, Elasticsearch down), in the light and dark schemes, a keyboard journey with Tab, Enter and typing and another through the All lists page (search, filter, open a list, back) and its pager and a visible focus indicator on each stop, no horizontal scrolling at 375px and 1280px (the All lists page included), stacked versus side-by-side layout, the editor's buttons on a phone, reduced motion |

Selectors go through `e2e/support/ui.ts`: roles and visible text first, so a restyle does not break tests. The transcript is found by its `.transcript` class, in that one file only.

#### Defects the suite found, now fixed

Each started as a `test.fail` that asserted the correct behaviour, so it stayed green while the defect existed and went red when it was fixed. They are now ordinary tests.

| Test | Defect that was fixed |
|---|---|
| `quality.e2e.ts`: dark scheme, "home page, with a list of every status" | The dark "Failed" badge was `#EE4C48` on `#4A1418`, a contrast of 4.1:1, where WCAG AA needs 4.5:1. `--danger-bg` is now `#360E12` (4.7:1) |
| `transcript.e2e.ts`: "focus returns to Edit instead of being lost to `<body>`" | If Save and confirm saved but the confirm then failed, the editor closed with no focus target. Focus now returns to Edit. The same fix applies when a 409 hides Confirm and Edit: focus goes to Reload (`two-tabs.e2e.ts`) |

A `test.fail` hides any failure, not only the one it is for, so when you use one, keep the setup in a separate test that asserts it without the annotation, and check once that the annotated test fails for the stated reason.

The fake is the weak point: it can drift from Elasticsearch. The live integration tests and the live smoke test below are the check on that.

`npm run test:e2e:live` runs `e2e/live/smoke.live.ts` against the cluster in `.env` (run `npm run setup-es` first). It uploads `example-lists/emily-en.png` as a list called "E2E smoke", edits and confirms it, checks the stored document and a `semantic` query, and deletes the list by id. It uses its own port (3101) and build folder (`.next-live`), costs a few OCR and embedding calls, and is not run in CI.

### Integration tests

These run against a real deployment and write to the `christmas-lists` index, so use a throwaway deployment or project.

1. Copy `.env.example` to `.env` and fill in `ES_URL` and `ES_API_KEY`. Make sure `printenv ES_URL` is empty or correct: variables already exported in your shell win over `.env`, and the tests would run against the wrong cluster.
2. Run `npm run setup-es`. The OCR endpoint (`.jina-reader`) must be enabled for your organisation, or the setup test below fails.
3. Run `OCR_FIXTURE=/path/to/handwritten-list.jpg npm run test:integration` (a `.png` or `.jpg` works).

| Test | Needs | Proves |
|---|---|---|
| `ocr.integration.test.ts` | `OCR_FIXTURE` pointing to a photo of handwriting | The request body and stream parsing in `lib/ocr.ts` really work. **If this fails, the endpoint's request or response shape has changed (it is a technical preview): fix `buildOcrBody` and `extractDelta`, then update their unit tests.** Skipped when `OCR_FIXTURE` is unset. |
| `lists.integration.test.ts` | A set-up cluster | Of 5 concurrent `claimList` calls, exactly one wins. A list and its photo are one document. The API returns the list without the photo, and serves the photo on its own. Test documents are deleted afterwards. |
| `confirm.integration.test.ts` | A set-up cluster whose `christmas-lists` mapping has `confirmed_at` and `ocr_semantic` (recreate the index, or add the two fields, if it predates them) | Through the library functions: a done list is not embedded until `confirmList`; after it a `semantic` query finds it and the stored chunks cover exactly the confirmed text; a second confirm is `already_confirmed` and the `_seq_no` does not change; `saveTranscript` sets `confirmed_at` to null and removes `ocr_semantic` from the stored document, so the old text is no longer found; confirming again embeds the new text only. A pending list is `not_ready`, an unknown one `not_found`. Confirming with stale text (the text from before an edit, or one trailing space off) is `changed` and writes nothing: `_seq_no` and the document are unchanged. On an already confirmed list, different text is `changed` and the same text is `already_confirmed`, and neither writes. Four concurrent confirms of the same text give exactly one `confirmed` and three `already_confirmed` with the same time, never a conflict. An edit racing four concurrent confirms never leaves an embedding that differs from the transcript. Every search is restricted to the ids the test created, and only those are deleted. |
| `setup.integration.test.ts` | A cluster with the OCR endpoint enabled | Two tests. A second `npm run setup-es` creates nothing and fails exactly as the first did, if at all. And `setup-es` exits 0, so the cluster is fully set up. The second test fails, with the script's output, if the OCR endpoint isn't available. |

### Live verification of the confirm step

Besides the integration test, the confirm step was checked by hand through the running app (create a list, run OCR, `POST /api/lists/<id>/confirm`, read the stored document and run a `semantic` query restricted to the test list's id). Things only the live run could show, so repeat it if the confirm code or the index mapping changes:

- A `semantic` query over a single document matches it whatever the query says, so "the new text is found" proves little on its own. The reliable checks are that the document has no `ocr_semantic` after an edit (nothing to match) and that its chunk offsets (`GET` with `_source_exclude_vectors=false`) cover exactly the confirmed text.
- A real-time `GET` of a document that has not been refreshed yet returns no chunks, so refresh before inspecting them.
- Four simultaneous confirms of the same text through the app all returned 200 with the same `confirmed_at`: the losers re-read and report the winner's confirmation. The stored state was one consistent document (`ocr_semantic` equal to `ocr_markdown`, one chunk covering the whole text).
- Confirming with stale text (a transcript edited after the person loaded it) is a 409 "The transcript has changed since you loaded it..." and leaves `_seq_no`, `confirmed_at` and `ocr_semantic` unchanged. That also holds for a list that is already confirmed: a stale tab is refused rather than told 200, so it can never claim its old text is confirmed. The same text on a confirmed list is a 200 with the original `confirmed_at` and no write. A confirm with no body or a blank transcript is a 400.
- An index that predates `confirmed_at` and `ocr_semantic` makes editing and confirming fail. The routes answer 502 and `setup-es` warns (a non-blocking "older mapping" result), but there is no migration: recreate the index. The 502 for that case is covered by route tests with a mocked failure, not by a live run.

## Coverage

`npm run test:coverage` prints a table and writes a report to `coverage/` (gitignored):

- `coverage/index.html`: browsable report
- `coverage/lcov.info`: for CI services and editor plugins
- `coverage/coverage-summary.json`: for scripts

Coverage is measured over `lib/**`, `app/api/**` and `components/**`. Tests, scripts, pages and framework files are excluded.

Thresholds in `vitest.config.ts` fail the coverage run if they are not met:

| Path | Lines | Functions | Branches |
|---|---|---|---|
| `lib/**` | 90% | 90% | 80% |
| `app/api/**` | 80% | 80% | 75% |
| `components/**` | 80% | 80% | 75% |

Treat coverage as a way to find untested branches, not as a goal. A percentage says nothing about whether the assertions are any good.

Current results at the time of writing: see the last `npm run test:coverage` run (all three areas are above their thresholds).

## Conventions

- Test files sit next to the code in `lib/` (`foo.test.ts`). Anything that needs a route, a component or the network lives under `tests/`.
- Component tests start with `// @vitest-environment jsdom`. Everything else runs in Node.
- Mock the Elasticsearch client through `./es` and never create a real client in a unit test.
- Fake timers are used for the OCR route's 1-second wait and its deadline, so the suite stays fast.
- When you fix a bug, add the test that would have caught it, at the lowest layer that can reproduce it.

## Not covered

| Gap | Why | If it matters |
|---|---|---|
| `scripts/*.ts` entry points | They run on import and call `process.exit`, so the scripts themselves can't be unit-tested. The decisions in them are extracted into `lib/confirm.ts`, `lib/cleanup.ts`, and `lib/setup.ts` and tested there. Only `setup-es` is covered end to end, in the integration tests. | Prompt wiring and the delete calls are only checked by running the scripts against a cluster. |
| Real camera hardware | `CameraCapture` is tested with a mocked camera in jsdom and in Chromium with its fake test-pattern camera, not with a phone camera, autofocus or a rear-camera choice. | Verify manually on a phone. |
| Real OCR accuracy | Not deterministic. The Hindi example in `example-lists/` came back as unrelated Bengali-looking text, while English and French lists were accurate. | Check by eye with your own fixtures, especially for non-Latin scripts. |
| Longer lists and chunked streaming | Only short lists were tried, and the endpoint sent each transcript as a single event. | Try a long or multi-section list and check the stream still reassembles correctly. |
| Toy matching | Not built yet. | Add tests with the feature: a mocked `search` for ranking logic and a live test for semantic results. |
| Search by meaning over confirmed lists | The search route (`GET /api/search`) and its UI do not exist yet (ADR-002 action items 3 and 4). Only the storage step is tested: the live test runs a raw `semantic` query. | Add route tests with a mocked client and a live relevance test when the route is built. |
| `setup-es` lists mapping and fail-early gating | The script cannot be unit-tested. The decisions are in `lib/setup.ts` and tested, but that the mapping contains `confirmed_at` and `ocr_semantic` with no `copy_to`, and that the lists index is not created without the embedding endpoint, were only checked by running the script (default, `.jina-embeddings-v5-text-small` and a missing `.does-not-exist` ID). `setup.integration.test.ts` does not create a fresh index with the new mapping. | Run `npm run setup-es -- --recreate` on a throwaway deployment, then the confirm integration test. |
| Screen readers | Focus, the live region and the date are checked in a real browser, and axe checks the rules a tool can check, but nothing here listens like a screen reader does. | Check by hand with a screen reader. |
| Safari for most flows | WebKit runs only the upload tests. Camera and the rest run in Chromium. | Add projects to `playwright.config.ts` if Safari matters. |
| Visual appearance | Layout is checked by measurement (no overflow, stacked or side by side), not by screenshot comparison, because baselines differ per OS. | Look at it. |
| `setup-es` older-mapping warning | `missingListFields` is unit-tested, but the script's call to `getMapping` and the `record` of the warning were only reviewed, not run against an old index (that would need `--recreate` or a throwaway deployment). | Run `setup-es` against a throwaway deployment with an old lists index. |
| All lists page against a real cluster | The search request (wildcard, `post_filter`, `filters` and `global` aggregations) is checked by unit tests and the fake, which can drift. It was run read-only against one live cluster by hand (6 lists), not on Serverless and not with many lists, and there is no live test for it. | Add a `/lists` step to `e2e/live/smoke.live.ts`, and try it with a few thousand lists ([ADR-004](architecture/adr-004-server-side-list-search-and-paging.md), action item 4). |
