# JinaBells

Example repo where jina-ocr-v1 helps Santa read children's Christmas lists as part of the app JinaBells.

TODO
![JinaBells Screenshot]()

Santa (or an elf) uploads takes a photo of a child's handwritten list, uploads a scan, or pastes a scan URL. Elasticsearch's `document_extraction` inference task, backed by jina-ocr-v1 on the Elastic Inference Service (EIS), transcribes it, and the text is stored in Elasticsearch.

> **Status:** the OCR flow (camera, upload or URL → transcript stored in Elasticsearch → list URL) is built but untested against a live cluster. The `document_extraction` request and stream shapes are still unconfirmed (see `buildOcrBody` and `extractDelta` in `lib/ocr.ts`). The extended toy-matching flow isn't built yet.

## Architecture

The application architecture is described in [ARCHITECTURE.md](ARCHITECTURE.md), which has the C4 system context and container diagrams, the OCR request flow and an evaluation of the design.

## Prerequisites

- Node.js 20 or later (developed on Node 24) and npm
- Elasticsearch 9.6+ or Elastic Cloud Serverless with EIS enabled. `document_extraction` is a technical preview, and the `.jina-reader` endpoint may need enabling on your deployment.
- An Elasticsearch API key with:
  - write access to the `christmas-lists` index
  - read access to the `toys` index
  - privileges to use the inference endpoints below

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
   | `ES_EMBED_INFERENCE_ID` | No | `text_embedding` endpoint for toy search. Defaults to `santa-embed`. |
   | `ES_EXTRACT_INFERENCE_ID` | No | `chat_completion` endpoint used to pull items out of the list. Optional: if blank, items are parsed from the Markdown list instead of an LLM. |

   The OCR variables only matter once you run the app. Check which endpoints your deployment has with `GET _inference` in Kibana Dev Tools.

3. Check the OCR endpoint exists, create the embedding endpoint, and create the `christmas-lists` and `toys` indices. It's safe to re-run, and `-- --recreate` rebuilds the indices:

   ```bash
   npm run setup-es
   ```

4. Optional, for the extended toy matching: seed the toy catalog (script still to be written):

   ```bash
   npm run seed-toys
   ```

## Run locally

```bash
npm run dev
```

Open http://localhost:3000. Camera access needs HTTPS except on `localhost`. To try the app on a phone, run `npx next dev --experimental-https` or put a tunnel such as ngrok in front of it.

Other scripts:

```bash
npm test        # run unit, route and component tests
npm run test:coverage   # same, with a coverage report
npm run build   # production build
npm start       # serve the production build
```

See [TESTING.md](TESTING.md) for the testing approach, coverage and the opt-in live-cluster tests.

## Privacy

The app handles images of children's handwriting. It stores a first name only and keeps images in Elasticsearch (not third-party storage). 

This app is for demo purposes only. Ensure that you only run it locally. Delete old lists when done using the, for example with a `delete_by_query` on `christmas-lists`, or remove everything with `npm run cleanup-es` (see below).

## Cleanup

Delete the `christmas-lists` and `toys` indices and the inference endpoints that `setup-es` created:

```bash
npm run cleanup-es -- --dry-run   # preview what would be deleted
npm run cleanup-es                # asks you to confirm with Y or N
```

Options: `--yes` skips the prompt (required when not in an interactive terminal), and `--keep-endpoints` deletes only the data. Preconfigured endpoints (IDs starting with `.`) are managed by Elastic and are never deleted.