# JinaBells

[![CI](https://github.com/carlyrichmond/santas-little-jina-ocr-list-helper/actions/workflows/ci.yml/badge.svg)](https://github.com/carlyrichmond/santas-little-jina-ocr-list-helper/actions/workflows/ci.yml)

Example repo where jina-ocr-v1 helps Santa read children's Christmas lists as part of the app JinaBells.

<!-- TODO: add a screenshot of the app here. -->

Santa (or an elf) takes a photo of a child's handwritten list or uploads a scan. Elasticsearch's `document_extraction` inference task, backed by jina-ocr-v1 on the Elastic Inference Service (EIS), transcribes it, and the text is stored in Elasticsearch.

> **Status:** the OCR flow (camera or upload → transcript stored in Elasticsearch → list URL) works end to end against a live `.jina-reader` endpoint on Elastic Cloud Serverless (see `buildOcrBody` and `extractDelta` in `lib/ocr.ts` for the confirmed request and response shapes). The list page shows the original photo above the transcript, so you can check the OCR against it. After reading, you can edit the transcript and press **Confirm transcript**. Only a confirmed transcript is stored for vector search, in a `semantic_text` field (`ocr_semantic`) next to the lexical `ocr_markdown`, and editing a confirmed list un-confirms it and removes the stored embedding. The search route and UI are not built yet (ADR-002). The transcript currently arrives as a single event rather than token by token. The extended toy-matching flow isn't built yet.

## Architecture

The application architecture is described in [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md), which has the C4 system context and container diagrams and the OCR request flow. The design decisions are recorded as ADRs in the same folder.

## Prerequisites

- Node.js 22.13 or later (developed on Node 24; `.nvmrc` pins 24) and npm. Node 20 is not supported because `@elastic/elasticsearch` needs Node 22, and Node 25 is excluded by Vitest. `npm install` refuses to run on an unsupported version.
- Elasticsearch 9.6+ or Elastic Cloud Serverless with EIS enabled. `document_extraction` is a technical preview, and Elastic's announcement says it is available with Enterprise subscriptions. If `GET _inference/document_extraction/.jina-reader` returns a 404, or creating your own endpoint fails with `403 Not authorized to use this model`, it isn't enabled for your organisation yet.
- An Elasticsearch API key. The running app needs:
  - read and write access to the `christmas-lists` index
  - the `monitor_inference` cluster privilege, to call the OCR endpoint and, when a transcript is confirmed, to trigger inference on the embedding endpoint. A key with narrower privileges has not been tested for the embedding step.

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
   | `ES_EMBED_INFERENCE_ID` | No | Embedding endpoint for the confirmed transcripts (`ocr_semantic`) and toy search. Defaults to the preconfigured `.jina-embeddings-v5-text-small` (`text_embedding`, 1024 dimensions). A custom ID that doesn't start with `.` is created by `setup-es` as an `embedding` endpoint with `jina-embeddings-v5-omni-nano`, and any preconfigured endpoint, such as `.jina-embeddings-v5-omni-nano`, works too. |

   The OCR variables only matter once you run the app. Check which endpoints your deployment has with `GET _inference` in Kibana Dev Tools.

   Variables already exported in your shell take precedence over `.env`, because Node's `--env-file` and Next.js don't override them. If a script or the app talks to the wrong cluster after you change `.env`, check `printenv ES_URL` and `unset` any stale values.

3. Check the OCR endpoint exists, create the embedding endpoint, and create the `christmas-lists` and `toys` indices. It's safe to re-run, but it leaves an existing index alone, so a change to an index mapping only takes effect after `-- --recreate`. The `christmas-lists` mapping now has `confirmed_at` and `ocr_semantic`. **After updating to this version, an existing `christmas-lists` index must be rebuilt with `npm run setup-es -- --recreate` (this deletes every list). Until then, saving an edit and confirming a transcript fail.** `setup-es` warns when it finds an older mapping but does not change it. It also needs the embedding endpoint: `setup-es` refuses to create the lists index without it. That rebuilds both indices and deletes every list and photo, after asking you to confirm with Y or N (`--yes` skips the prompt):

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

Open http://localhost:3000. Camera access needs HTTPS except on `localhost`. To try the app on a phone, run `npx next dev --experimental-https` and open it over your own network. The app has no authentication, so don't put it behind a public tunnel such as ngrok (see [Privacy](#privacy)).

Other scripts:

```bash
npm test                  # run unit, route and component tests
npm run test:coverage     # same, with a coverage report
npm run test:integration  # opt-in tests against a live cluster (see TESTING.md)
npm run test:e2e          # browser tests against a fake Elasticsearch (needs `npx playwright install chromium webkit` once)
npm run lint              # ESLint
npm run format            # Prettier: rewrite files to the project style
npm run format:check      # Prettier: fail if any file is not in the project style
npm run typecheck         # TypeScript 7 type check (use this, not `npx tsc`, which runs TypeScript 6)
npm run build             # production build
npm start                 # serve the production build
```

See [TESTING.md](TESTING.md) for the testing approach, coverage and the opt-in live-cluster tests.

Building needs no network access: the fonts (Inter and Space Mono) are bundled in [`app/fonts`](app/fonts), with their licences, instead of being fetched from Google Fonts.

## Example lists

`example-lists/` has eight handwritten Christmas lists to try the OCR on, in six languages.

| File            | Language   | Source                                                                   |
| --------------- | ---------- | ------------------------------------------------------------------------ |
| `aarav-hi.png`  | Hindi      | Generated with help from Claude                                          |
| `emily-en.png`  | English    | Generated with help from Claude                                          |
| `ines-pt.png`   | Portuguese | Generated with help from Claude                                          |
| `lea-fr.png`    | French     | Generated with help from Claude                                          |
| `matteo-it.png` | Italian    | Generated with help from Claude                                          |
| `pablo-es.png`  | Spanish    | Generated with help from Claude                                          |
| `luna-fr.png`   | French     | Photograph of a real child's letter, from one of the news articles below |
| `rafael-fr.png` | French     | Photograph of a real child's letter, from one of the news articles below |

The two photographs are included only to show OCR working on real handwriting. They come from these articles, and remain the property of their original authors and publishers. If you are the owner of one and want it removed, please open an issue on this repository.

- Le Dauphiné Libéré, 24 December 2020: [Montélimar: drôles, tendres, colorées, voici de jolies lettres au père Noël](https://www.ledauphine.com/insolite/2020/12/24/montelimar-droles-tendres-colorees-voici-de-jolies-lettres-au-pere-noel)
- La Nouvelle République, 21 December 2022: [Châteauroux: plus que quelques jours pour poster sa lettre au Père Noël](https://www.lanouvellerepublique.fr/indre/chateauroux-plus-que-quelques-jours-pour-poster-sa-lettre-au-pere-noel)

OCR quality varies by script: the Hindi example is read poorly (see [TESTING.md](TESTING.md#not-covered)).

## Privacy

The app handles images of children's handwriting. It stores a first name only and keeps images in Elasticsearch (not third-party storage), as a field of each list document, so the original list can be shown beside the text read from it. The photo is never returned with the list itself: the API serves it separately.

**There is no authentication.** Anyone who can reach the app can see every list and photo and trigger paid OCR calls. Run it only on localhost or a network you trust. Don't expose it with a tunnel such as ngrok, and don't deploy it as it is. This is a deliberate choice for a demo that isn't meant for production: see [ADR-003](architecture/adr-003-no-authentication-for-a-demo.md).

This app is for demo purposes only. Ensure that you only run it locally. Delete old lists when you are done. A list and its photo are one document, so deleting a list, for example with a `delete_by_query` on `christmas-lists`, removes its photo too. Or remove everything with `npm run cleanup-es` (see below).

## Cleanup

Delete the `christmas-lists` and `toys` indices and the inference endpoints that `setup-es` created:

```bash
npm run cleanup-es -- --dry-run   # preview what would be deleted
npm run cleanup-es                # asks you to confirm with Y or N (y or yes)
```

Options: `--yes` skips the prompt (required when not in an interactive terminal), and `--keep-endpoints` deletes only the data. Preconfigured endpoints (IDs starting with `.`) are managed by Elastic and are never deleted.