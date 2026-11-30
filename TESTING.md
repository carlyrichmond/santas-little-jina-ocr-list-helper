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
| Unit | `lib/*.test.ts` | Yes | `lib/ocr.ts` (request body, SSE parsing including the BOM, delta extraction, streaming), `lib/lists.ts` (create with its photo in the same document, the allowlist that keeps the photo out of the API, reading the photo on its own, claim, release, update, search), `lib/validation.ts`, `lib/image.ts` (sizing), `lib/es.ts` (client setup, defaults), `lib/es-errors.ts` (not-found detection and root-cause messages, shared by the app and the scripts), `lib/access.ts` and `lib/gate.ts` (the password gate: the rules, using header sets captured from a real Next.js server, and the 401 and 503 responses), and the logic extracted from the scripts: `lib/confirm.ts` (Y/N answers), `lib/cleanup.ts` (which endpoints are deletable), `lib/setup.ts` (version check, exit-code rule) and `lib/toys.ts` (sample catalog, bulk results) |
| Route handler | `tests/api/*.test.ts` | Yes | Every route under `app/api/lists`: size limits, validation, PATCH conflict, image hardening headers, and the OCR route's busy-wait, deadline, abort, empty transcript, error sanitising, reading the photo only after winning the claim (missing photo, failed read), and `proxy.ts` (what the gate covers and leaves open) |
| Component | `tests/components/*.test.tsx` | Yes | `StreamingTranscript`, `NewListForm`, `RecentLists`, `CameraCapture`, `CopyLink`, and `prepareImage`, using jsdom, Testing Library, a fake `EventSource` and a stubbed `fetch` |
| Integration | `tests/integration/*.test.ts` | **No** (opt-in) | OCR against a real cluster, concurrent `claimList`, a list and its photo being one document that the API returns without the photo, and `setup-es` idempotency |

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
| `setup.integration.test.ts` | A cluster with the OCR endpoint enabled | Two tests. A second `npm run setup-es` creates nothing and fails exactly as the first did, if at all. And `setup-es` exits 0, so the cluster is fully set up. The second test fails, with the script's output, if the OCR endpoint isn't available. |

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

Current results at the time of writing: `lib` 100% lines and 97% branches, `app/api` 100% lines and 95% branches, `components` 99% lines and 92% branches.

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
| The password gate on a live server | The unit tests use header sets captured from a real server, but only a running Next.js server shows what `x-forwarded-*` headers it really adds. | Build a copy with `next build --webpack` and `next start` it on two ports, one with a password and one without, and check the matrix in the verify skill. |
| Browser end-to-end | Needs a live cluster, a fixture and a browser runner, which is a lot for a demo. | A single Playwright smoke test: upload a fixture, watch the transcript stream, edit it and reload. |
| Real OCR accuracy | Not deterministic. The Hindi example in `example-lists/` came back as unrelated Bengali-looking text, while English and French lists were accurate. | Check by eye with your own fixtures, especially for non-Latin scripts. |
| Longer lists and chunked streaming | Only short lists were tried, and the endpoint sent each transcript as a single event. | Try a long or multi-section list and check the stream still reassembles correctly. |
| Toy matching | Not built yet. | Add tests with the feature: a mocked `search` for ranking logic and a live test for semantic results. |
