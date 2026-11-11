# Testing

## Philosophy

JinaBells is a demo app. Its value is showing `document_extraction` with jina-ocr-v1 working end to end, so testing effort goes where a bug would be most embarrassing or most expensive, not where it is easiest to raise a coverage number.

1. **Test behavior at the boundaries, not implementation.** Tests call exported functions, route handlers and rendered components. They assert on responses, stored documents and what the user sees.
2. **Spend effort by risk.** In order: the OCR contract with Elasticsearch, the claim logic that stops duplicate paid OCR runs, the HTTP boundary (size limits, validation, content types), then UI interactions.
3. **Mock only at the edge.** The Elasticsearch client, `EventSource` and `fetch` are faked. Our own modules are mocked only to isolate the layer under test (route tests mock `lib/lists` and `lib/ocr`, and `lib/lists` tests mock the client).
4. **Mocks can't tell us what the cluster does.** The `document_extraction` request body and stream shape are unconfirmed (see `buildOcrBody` and `extractDelta` in `lib/ocr.ts`). Unit tests only prove the code agrees with our guess. The opt-in integration tests are what confirm it.
5. **Skip what isn't ours.** No tests for Next.js framework code (`layout`, `manifest`, pages) or trivial presentational components.

## The pyramid

| Layer | Where | Runs by default | What it covers |
|---|---|---|---|
| Unit | `lib/*.test.ts` | Yes | `lib/ocr.ts` (SSE parsing, delta extraction, streaming), `lib/lists.ts` (create, claim, release, update, search), `lib/validation.ts`, `lib/image.ts` (sizing), `lib/es.ts` (client setup, defaults) |
| Route handler | `tests/api/*.test.ts` | Yes | Every route under `app/api/lists`: size limits, validation, PATCH conflict, image hardening headers, and the OCR route's busy-wait, abort, empty transcript and error sanitising |
| Component | `tests/components/*.test.tsx` | Yes | `StreamingTranscript`, `NewListForm`, `RecentLists`, and `prepareImage`, using jsdom, Testing Library, a fake `EventSource` and a stubbed `fetch` |
| Integration | `tests/integration/*.test.ts` | **No** (opt-in) | OCR against a real cluster, concurrent `claimList`, and `setup-es` idempotency |

There is no browser end-to-end test yet. See [Not covered](#not-covered).

## Running the tests

```bash
npm test                  # unit, route and component tests (no network, no .env needed)
npm run test:watch        # watch mode
npm run test:coverage     # same tests plus a coverage report
npm run test:integration  # live-cluster tests (see below)
npm run lint
```

The default suite needs no Elasticsearch. Integration tests skip themselves unless you opt in, so `npm test` is safe in CI.

### Integration tests

These run against a real deployment and write to the `christmas-lists` index, so use a throwaway deployment or project.

1. Copy `.env.example` to `.env` and fill in `ES_URL` and `ES_API_KEY`.
2. Run `npm run setup-es`.
3. Run `OCR_FIXTURE=/path/to/handwritten-list.jpg npm run test:integration`.

| Test | Needs | Proves |
|---|---|---|
| `ocr.integration.test.ts` | `OCR_FIXTURE` pointing to a photo of handwriting | The request body and stream parsing in `lib/ocr.ts` really work. **If this fails, fix `buildOcrBody` and `extractDelta`, then update their unit tests to the confirmed shape.** Skipped when `OCR_FIXTURE` is unset. |
| `lists.integration.test.ts` | A set-up cluster | Of 5 concurrent `claimList` calls, exactly one wins. Test documents are deleted afterwards. |
| `setup.integration.test.ts` | A set-up cluster | A second `npm run setup-es` succeeds and reports everything as existing. |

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
| `components/**` | no threshold | | |

Components have no threshold on purpose: the value is in the interaction tests, and a percentage would push us to test markup. Treat coverage as a way to find untested branches, not as a goal.

Current results at the time of writing: `lib` 100% lines and 96% branches, `app/api` 100% lines, `components` 100% lines. Thresholds in `vitest.config.ts` fail the run if any area drops below its target.

## Conventions

- Test files sit next to the code in `lib/` (`foo.test.ts`). Anything that needs a route, a component or the network lives under `tests/`.
- Component tests start with `// @vitest-environment jsdom`. Everything else runs in Node.
- Mock the Elasticsearch client through `./es` and never create a real client in a unit test.
- Fake timers are used for the OCR route's 1-second wait, so the suite stays fast.
- When you fix a bug, add the test that would have caught it, at the lowest layer that can reproduce it.

## Not covered

| Gap | Why | If it matters |
|---|---|---|
| `scripts/*.ts` entry points | They run on import and call `process.exit`, so the scripts themselves can't be unit-tested. The decisions in them are extracted into `lib/confirm.ts`, `lib/cleanup.ts`, `lib/setup.ts` and `lib/toys.ts` and tested there. Only `setup-es` idempotency is covered end to end, in the integration test. | Prompt wiring and the delete calls themselves are only checked by running the scripts against a cluster. |
| `CameraCapture` | Tested with a mocked `getUserMedia` and canvas, so logic is covered but real camera hardware isn't. | Verify manually on a phone. |
| Browser end-to-end | Needs a live cluster, a fixture and a browser runner, which is a lot for a demo. | A single Playwright smoke test: upload a fixture, watch the transcript stream, edit it and reload. |
| Real OCR accuracy | Not deterministic. | Check by eye with your own fixtures. |
| Toy matching | Not built yet. | Add tests with the feature: a mocked `search` for ranking logic and a live test for semantic results. |
