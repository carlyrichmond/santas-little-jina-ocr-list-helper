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
| Unit | `lib/*.test.ts` | Yes | `lib/ocr.ts` (request body, SSE parsing including the BOM, delta extraction, streaming), `lib/lists.ts` (create with its photo in the same document, the allowlist that keeps the photo and the embedding out of the API, reading the photo on its own, claim, release, update, search, `confirmList(id, expectedText)` for every result kind with its exact guarded update (including `changed` on any difference in the text, the order of the checks (`not_ready`, then `changed`, then `already_confirmed`, so a stale tab is never told its text is confirmed), and the re-read on a 409 in all four outcomes), and `saveTranscript`, the scripted edit that un-confirms and drops the embedding, with the text passed as a parameter), `lib/validation.ts`, `lib/image.ts` (sizing), `lib/es.ts` (client setup, defaults), `lib/es-errors.ts` (not-found detection and root-cause messages, shared by the app and the scripts), and the logic extracted from the scripts: `lib/confirm.ts` (Y/N answers), `lib/cleanup.ts` (which endpoints are deletable), `lib/setup.ts` (version check, exit-code rule, `endpointAction`, `endpointResultName`, `requiredResults`, which makes the embedding endpoint blocking, and `missingListFields`, whose warning cannot block the run), and the `ConfirmListBody` schema in `lib/validation.ts` and `lib/toys.ts` (sample catalog, bulk results) |
| Route handler | `tests/api/*.test.ts` | Yes | Every route under `app/api/lists`, including `POST /api/lists/[id]/confirm` (the required body and its 400s, every status and body, the 502 that never leaks the real error) and PATCH's 502 for any Elasticsearch failure: size limits, validation, PATCH going through `saveTranscript` and its 400/404/409 rules, image hardening headers, and the OCR route's busy-wait, deadline, abort, empty transcript, error sanitising, and reading the photo only after winning the claim (missing photo, failed read) |
| Component | `tests/components/*.test.tsx` | Yes | `StreamingTranscript` (including the Confirm button: only for a finished unconfirmed list, "Confirming…" and disabled in flight, the POST body being the displayed text, Edit disabled and a second click ignored while confirming, the status region (empty on first render, set only by a confirm in this session, cleared by edit, save and retry, present in the editing view too), focus moving to Edit, the UTC en-GB date in several time zones, the `changed` message, a cleared error on opening the editor, nothing set after unmount, badge on success, alerts on a server or network failure, back to unconfirmed with a note after an edit), `NewListForm`, `RecentLists`, `CameraCapture`, `CopyLink`, and `prepareImage`, using jsdom, Testing Library, a fake `EventSource` and a stubbed `fetch` |
| Integration | `tests/integration/*.test.ts` | **No** (opt-in) | OCR against a real cluster, concurrent `claimList`, a list and its photo being one document that the API returns without the photo, `setup-es` idempotency, and the confirm step: embedding on confirm, idempotent re-confirm, and the embedding removed on edit |

There is no browser end-to-end test yet. See [Not covered](#not-covered).

## Running the tests

```bash
npm test                  # unit, route and component tests (no network, no .env needed)
npm run test:watch        # watch mode
npm run test:coverage     # same tests plus a coverage report
npm run test:integration  # live-cluster tests (see below)
npm run lint
npm run format:check      # Prettier
npm run typecheck         # use this, not `npx tsc`: that runs TypeScript 6 because of the lint shim in eslint.config.mjs
```

The default suite needs no Elasticsearch. Integration tests skip themselves unless you opt in, so `npm test` is safe in CI.

### CI

`.github/workflows/ci.yml` runs on every push to `main` and every pull request, on Node 22 and 24 (the supported range in `package.json`). It runs `npm ci`, lint, `format:check`, `typecheck`, the tests with coverage (so a drop below the thresholds fails the build) and `next build`. The live-cluster integration tests are not run there, because they need a cluster and credentials.

### Integration tests

These run against a real deployment and write to the `christmas-lists` index, so use a throwaway deployment or project.

1. Copy `.env.example` to `.env` and fill in `ES_URL` and `ES_API_KEY`. Make sure `printenv ES_URL` is empty or correct: variables already exported in your shell win over `.env`, and the tests would run against the wrong cluster.
2. Run `npm run setup-es`. The OCR endpoint (`.jina-reader`) must be enabled for your organisation, or the setup test below fails.
3. Run `OCR_FIXTURE=/path/to/handwritten-list.jpg npm run test:integration` (a `.png` or `.jpg` works).

| Test | Needs | Proves |
|---|---|---|
| `ocr.integration.test.ts` | `OCR_FIXTURE` pointing to a photo of handwriting | The request body and stream parsing in `lib/ocr.ts` really work. **If this fails, the endpoint's request or response shape has changed (it is a technical preview): fix `buildOcrBody` and `extractDelta`, then update their unit tests.** Skipped when `OCR_FIXTURE` is unset. |
| `lists.integration.test.ts` | A set-up cluster | Of 5 concurrent `claimList` calls, exactly one wins. A list and its photo are one document. The API returns the list without the photo, and serves the photo on its own. Test documents are deleted afterwards. |
| `seed-toys.integration.test.ts` | A set-up cluster with the embedding endpoint | `npm run seed-toys` indexes all 20 sample toys, a second run overwrites rather than duplicates, and a search by meaning finds the right toy, which shows the embeddings were really created. Only the toys the script seeds are removed afterwards. |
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
| `scripts/*.ts` entry points | They run on import and call `process.exit`, so the scripts themselves can't be unit-tested. The decisions in them are extracted into `lib/confirm.ts`, `lib/cleanup.ts`, `lib/setup.ts` and `lib/toys.ts` and tested there. Only `setup-es` and `seed-toys` are covered end to end, in the integration tests. | Prompt wiring and the delete calls are only checked by running the scripts against a cluster. The `seed-toys` bulk call has a live integration test. |
| `CameraCapture` | Tested with a mocked `getUserMedia` and canvas, so logic is covered but real camera hardware isn't. | Verify manually on a phone. |
| Browser end-to-end | Needs a live cluster, a fixture and a browser runner, which is a lot for a demo. | A single Playwright smoke test: upload a fixture, watch the transcript stream, edit it and reload. |
| Real OCR accuracy | Not deterministic. The Hindi example in `example-lists/` came back as unrelated Bengali-looking text, while English and French lists were accurate. | Check by eye with your own fixtures, especially for non-Latin scripts. |
| Longer lists and chunked streaming | Only short lists were tried, and the endpoint sent each transcript as a single event. | Try a long or multi-section list and check the stream still reassembles correctly. |
| Toy matching | Not built yet. | Add tests with the feature: a mocked `search` for ranking logic and a live test for semantic results. |
| Search by meaning over confirmed lists | The search route (`GET /api/search`) and its UI do not exist yet (ADR-002 action items 3 and 4). Only the storage step is tested: the live test runs a raw `semantic` query. | Add route tests with a mocked client and a live relevance test when the route is built. |
| `setup-es` lists mapping and fail-early gating | The script cannot be unit-tested. The decisions are in `lib/setup.ts` and tested, but that the mapping contains `confirmed_at` and `ocr_semantic` with no `copy_to`, and that the lists index is not created without the embedding endpoint, were only checked by running the script (default, `.jina-embeddings-v5-text-small` and a missing `.does-not-exist` ID). `setup.integration.test.ts` does not create a fresh index with the new mapping. | Run `npm run setup-es -- --recreate` on a throwaway deployment, then the confirm integration test. |
| Concurrent confirm and edit in the browser | The race is covered at the library level (live), by the sequence-number guard in unit tests and by the stale-text check live through the API, not through two real browser tabs. The component tests only fake the server's reply. | Manual check with two tabs. |
| Focus, the live region and the date in a real browser | Tested in jsdom (focus, role `status`, time zones via `TZ`), not with a screen reader or a real hydration. | Check by hand with a keyboard and a screen reader. |
| `setup-es` older-mapping warning | `missingListFields` is unit-tested, but the script's call to `getMapping` and the `record` of the warning were only reviewed, not run against an old index (that would need `--recreate` or a throwaway deployment). | Run `setup-es` against a throwaway deployment with an old lists index. |
| `RecentLists` "Confirmed" indication | Optional in the spec and not built. | Add a component test if it is added. |
