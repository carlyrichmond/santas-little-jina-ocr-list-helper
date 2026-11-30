# JinaBells

[![CI](https://github.com/carlyrichmond/santas-little-jina-ocr-list-helper/actions/workflows/ci.yml/badge.svg)](https://github.com/carlyrichmond/santas-little-jina-ocr-list-helper/actions/workflows/ci.yml)

Example repo where jina-ocr-v1 helps Santa read children's Christmas lists as part of the app JinaBells.

<!-- TODO: add a screenshot of the app here. -->

Santa (or an elf) takes a photo of a child's handwritten list or uploads a scan. Elasticsearch's `document_extraction` inference task, backed by jina-ocr-v1 on the Elastic Inference Service (EIS), transcribes it, and the text is stored in Elasticsearch.

> **Status:** the OCR flow (camera or upload → transcript stored in Elasticsearch → list URL) works end to end against a live `.jina-reader` endpoint on Elastic Cloud Serverless (see `buildOcrBody` and `extractDelta` in `lib/ocr.ts` for the confirmed request and response shapes). The list page shows the original photo above the transcript, so you can check the OCR against it. The transcript currently arrives as a single event rather than token by token. The extended toy-matching flow isn't built yet.

## Architecture

The application architecture is described in [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md), which has the C4 system context and container diagrams and the OCR request flow. The design decisions are recorded as ADRs in the same folder.

## Prerequisites

- Node.js 22.13 or later (developed on Node 24; `.nvmrc` pins 24) and npm. Node 20 is not supported because `@elastic/elasticsearch` needs Node 22, and Node 25 is excluded by Vitest. `npm install` refuses to run on an unsupported version.
- Elasticsearch 9.6+ or Elastic Cloud Serverless with EIS enabled. `document_extraction` is a technical preview, and Elastic's announcement says it is available with Enterprise subscriptions. If `GET _inference/document_extraction/.jina-reader` returns a 404, or creating your own endpoint fails with `403 Not authorized to use this model`, it isn't enabled for your organisation yet.
- An Elasticsearch API key. The running app needs:
  - read and write access to the `christmas-lists` index
  - the `monitor_inference` cluster privilege, to call the OCR endpoint

  `npm run setup-es`, `seed-toys` and `cleanup-es` need more: create and delete index access on `christmas-lists` and `toys`, write access to `toys` for seeding, and the `manage_inference` cluster privilege to create and delete endpoints. Use a separate key for these if you prefer to keep the runtime key narrow.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy the example environment file and fill it in:

   ```bash
   cp .env.example .env
   ```

   | Variable | Required | Description |
   | --- | --- | --- |
   | `ES_URL` | Yes | Elasticsearch endpoint, e.g. `https://your-deployment.es.region.cloud.es.io` |
   | `ES_API_KEY` | Yes | Elasticsearch API key (see the privileges above) |
   | `ES_OCR_INFERENCE_ID` | No | `document_extraction` endpoint used for OCR. Defaults to the preconfigured `.jina-reader`. |
   | `APP_PASSWORD` | No | If set, **every** request to the app must sign in with it (HTTP Basic auth, any username), local ones included. Set it before using a tunnel or another device. Without it the app only answers on localhost. See [Access](#access). |
   | `ES_EMBED_INFERENCE_ID` | No | `embedding` endpoint for toy search. Defaults to `santa-embed`, which `setup-es` creates with `jina-embeddings-v5-omni-nano`. You can instead point it at the preconfigured `.jina-embeddings-v5-omni-nano`. |

   The OCR variables only matter once you run the app. Check which endpoints your deployment has with `GET _inference` in Kibana Dev Tools.

   Variables already exported in your shell take precedence over `.env`, because Node's `--env-file` and Next.js don't override them. If a script or the app talks to the wrong cluster after you change `.env`, check `printenv ES_URL` and `unset` any stale values.

3. Check the OCR endpoint exists, create the embedding endpoint, and create the `christmas-lists` and `toys` indices. It's safe to re-run, but it leaves an existing index alone, so a change to an index mapping only takes effect after `-- --recreate`. That rebuilds both indices and deletes every list and photo, after asking you to confirm with Y or N (`--yes` skips the prompt):

   ```bash
   npm run setup-es
   ```

4. Optional, for the extended toy matching: seed a sample toy catalog (safe to re-run):

   ```bash
   npm run seed-toys
   ```

## Run locally

```bash
npm run dev
```

Open http://localhost:3000. Camera access needs HTTPS except on `localhost`. To try the app on a phone, run `npx next dev --experimental-https` or put a tunnel such as ngrok in front of it, and **set `APP_PASSWORD` first** (see [Access](#access)).

Other scripts:

```bash
npm test                  # run unit, route and component tests
npm run test:coverage     # same, with a coverage report
npm run test:integration  # opt-in tests against a live cluster (see TESTING.md)
npm run lint              # ESLint
npm run format            # Prettier: rewrite files to the project style
npm run format:check      # Prettier: fail if any file is not in the project style
npm run typecheck         # TypeScript 7 type check (use this, not `npx tsc`, which runs TypeScript 6)
npm run build             # production build
npm start                 # serve the production build
```

See [TESTING.md](TESTING.md) for the testing approach, coverage and the opt-in live-cluster tests.

## Access

The app holds photos of children's handwriting and makes paid OCR calls, and it has no accounts, so access is one shared password.

- **`APP_PASSWORD` set:** every request, from anywhere, needs it. Your browser asks for it (any username). This is the real protection. A request can't prove it came from your own machine, because Next.js doesn't expose the connecting address and passes through whatever a client puts in `Host` and `X-Forwarded-*`. So a local request needs the password too.
- **No password (the default for local development):** the app answers requests that look local and refuses ones that look like they came from another device or a tunnel, with a message to set a password. That is a guard against exposing the app by accident. It is **not** a security boundary, because the headers it reads can be faked. Don't rely on it.
- The web app manifest and icons stay open, because browsers fetch them without credentials.

The rules are in `lib/access.ts`, and `proxy.ts` applies them to every request.

## Privacy

The app handles images of children's handwriting. It stores a first name only and keeps images in Elasticsearch (not third-party storage), as a field of each list document, so the original list can be shown beside the text read from it. The photo is never returned with the list itself: the API serves it separately.

This app is for demo purposes only. Ensure that you only run it locally. Delete old lists when you are done. A list and its photo are one document, so deleting a list, for example with a `delete_by_query` on `christmas-lists`, removes its photo too. Or remove everything with `npm run cleanup-es` (see below).

## Cleanup

Delete the `christmas-lists` and `toys` indices and the inference endpoints that `setup-es` created:

```bash
npm run cleanup-es -- --dry-run   # preview what would be deleted
npm run cleanup-es                # asks you to confirm with Y or N (y or yes)
```

Options: `--yes` skips the prompt (required when not in an interactive terminal), and `--keep-endpoints` deletes only the data. Preconfigured endpoints (IDs starting with `.`) are managed by Elastic and are never deleted.