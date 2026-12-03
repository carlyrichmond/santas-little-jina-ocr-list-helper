# JinaBells

[![CI](https://github.com/carlyrichmond/santas-little-jina-ocr-list-helper/actions/workflows/ci.yml/badge.svg)](https://github.com/carlyrichmond/santas-little-jina-ocr-list-helper/actions/workflows/ci.yml)

Example repo where jina-ocr-v1 helps Santa read children's Christmas lists as part of the app JinaBells.

![JinaBells Web and Mobile Screenshots](./screenshots/jina-bells-mobile-and-web.png)

Santa (or an elf) takes a photo of a child's handwritten list or uploads a scan. Elasticsearch's `document_extraction` inference task, backed by jina-ocr-v1 on the Elastic Inference Service (EIS), transcribes it, and the text is stored in Elasticsearch.

## What it does

![Santa and his elves using JinaBells in his workshop](./screenshots/santa-workshop.png)

The app includes the following features:

- **New list** (`/`): name the child, then take a photo with the camera or upload a scan. The photo is resized in the browser, stored in Elasticsearch, and read by jina-ocr-v1.
- **List page** (`/lists/<id>`): the original photo beside the transcript as it streams in. You can edit the transcript, retry a failed read, copy the list's link, and see when and how the list was uploaded.
- **Confirm transcript**: only a confirmed transcript is embedded, into a `semantic_text` field (`ocr_semantic`) next to the lexical `ocr_markdown`. Editing a confirmed list un-confirms it and removes the stored embedding.
- **All lists** (`/lists`): every saved list, newest first, 20 to a page, with its upload time, source (camera or upload) and status. A failed list shows why. Search by the child's name, and filter by status (To review, Confirmed, Failed, Reading, Waiting) with counts. The state is in the URL, so a filtered page can be bookmarked or shared. Home also lists the ten most recent lists.

## Architecture

The application architecture is described in [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md), which has the C4 system context and container diagrams and the OCR request flow. The key components are also depicted below:

![JinaBells Architecture](./screenshots/c4-system-context.png)


The design decisions are recorded as ADRs in the same folder.

## Prerequisites

- Node.js 22.13 or later on an even-numbered release: 22.13+, 24, or 26 and up (developed on Node 24; `.nvmrc` pins 24) and npm. Node 20 is not supported because `@elastic/elasticsearch` needs Node 22, and Node 23 and 25 are excluded by the `engines` range in `package.json` (Vitest does not support 25). `npm install` refuses to run on an unsupported version.
- Elasticsearch 9.6+ or Elastic Cloud Serverless with EIS enabled. `document_extraction` is a technical preview, and Elastic's announcement says it is available with Enterprise subscriptions. If `GET _inference/document_extraction/.jina-reader` returns a 404, or creating your own endpoint fails with `403 Not authorized to use this model`, it isn't enabled for your organisation yet.
- An Elasticsearch API key. The running app needs:
  - read and write access to the `christmas-lists` index
  - the `monitor_inference` cluster privilege, to call the OCR endpoint and, when a transcript is confirmed, to trigger inference on the embedding endpoint. A key with narrower privileges has not been tested for the embedding step.

  `npm run setup-es` and `cleanup-es` need more: create and delete index access on `christmas-lists`, and the `manage_inference` cluster privilege to create and delete endpoints. Use a separate key for these if you prefer to keep the runtime key narrow.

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
   | `ES_EMBED_INFERENCE_ID` | No | Embedding endpoint for the confirmed transcripts (`ocr_semantic`). Defaults to the preconfigured `.jina-embeddings-v5-text-small` (`text_embedding`, 1024 dimensions). A custom ID that doesn't start with `.` is created by `setup-es` as an `embedding` endpoint with `jina-embeddings-v5-omni-nano`, and any preconfigured endpoint, such as `.jina-embeddings-v5-omni-nano`, works too. |

   The OCR variables only matter once you run the app. Check which endpoints your deployment has with `GET _inference` in Kibana Dev Tools.

   Variables already exported in your shell take precedence over `.env`, because Node's `--env-file` and Next.js don't override them. If a script or the app talks to the wrong cluster after you change `.env`, check `printenv ES_URL` and `unset` any stale values.

3. Check the OCR endpoint exists, create the embedding endpoint, and create the `christmas-lists` index:

   ```bash
   npm run setup-es
   ```

   - It is safe to re-run, but it leaves an existing index alone, so a change to an index mapping only takes effect after `npm run setup-es -- --recreate`. That deletes and rebuilds the index, **including every list and photo**, after asking you to confirm with Y or N (`--yes` skips the prompt).
   - It needs the embedding endpoint, and refuses to create the lists index without it.
   - The `christmas-lists` mapping has `confirmed_at` and `ocr_semantic` (added with the confirm step). **An index created before that must be rebuilt with `--recreate`: until then, saving an edit and confirming a transcript fail.** `setup-es` warns when it finds an older mapping, but does not change it.

## Run locally

```bash
npm run dev
```

Open http://localhost:3000. Add a list from the home page, or try one of the [example lists](#example-lists), then open **All lists** in the header. If the pages show "Could not load the lists" or "Recent lists will appear here once Elasticsearch is set up", check `.env` and run `npm run setup-es`. Camera access needs HTTPS except on `localhost`. To try the app on a phone, run `npx next dev --experimental-https` and open it over your own network. The app has no authentication, so don't put it behind a public tunnel such as ngrok (see [Privacy](#privacy)).

Other scripts:

```bash
npm test                  # run unit, route and component tests
npm run test:coverage     # same, with a coverage report
npm run test:integration  # opt-in tests against a live cluster (see TESTING.md)
npm run test:e2e          # browser tests against a fake Elasticsearch (needs `npx playwright install chromium webkit` once)
npm run test:e2e:live     # one opt-in browser smoke test against your real cluster (see TESTING.md)
npm run lint              # ESLint
npm run format            # Prettier: rewrite files to the project style
npm run format:check      # Prettier: fail if any file is not in the project style
npm run typecheck         # TypeScript 7 type check (use this, not `npx tsc`, which runs TypeScript 6)
npm run render-c4         # re-render the C4 system-context picture in screenshots/ from design/c4-system-context.html
npm run build             # production build
npm start                 # serve the production build
```

See [TESTING.md](TESTING.md) for the testing approach, coverage and the opt-in live-cluster tests.

Building needs no network access: the fonts (Inter and Space Mono) are bundled in [`app/fonts`](app/fonts), with their licences, instead of being fetched from Google Fonts.

## HTTP routes

Pages: `/` (new list and recent lists), `/lists` (all lists, with `?q=`, `?status=` and `?page=`) and `/lists/<id>` (one list). The API is under `/api/lists` and has no authentication:

| Route | Purpose |
| --- | --- |
| `GET /api/lists` | The ten most recent lists (never the photo) |
| `POST /api/lists` | Create a list from a name and a base64 photo, returns its id |
| `GET /api/lists/<id>` | One list (never the photo) |
| `PATCH /api/lists/<id>` | Save an edited transcript, which un-confirms the list |
| `GET /api/lists/<id>/image` | The photo |
| `GET /api/lists/<id>/ocr` | Read the photo with jina-ocr-v1, streamed as server-sent events |
| `POST /api/lists/<id>/confirm` | Confirm the transcript the person is looking at, which embeds it |

## Project layout

| Folder | What is in it |
| --- | --- |
| `app/` | Next.js App Router pages (`/`, `/lists`, `/lists/[id]`), the API route handlers under `app/api/lists`, the stylesheet and the bundled fonts |
| `components/` | React components: the new-list form, camera capture, the streaming transcript, the All lists table, the masthead and navigation |
| `lib/` | Elasticsearch client and index code (`es.ts`, `lists.ts`, `ocr.ts`), request validation, image sizing, and the logic the scripts use, each with a unit test next to it |
| `scripts/` | `setup-es` and `cleanup-es` |
| `tests/`, `e2e/` | Route, component and opt-in integration tests, and the browser tests with their fake Elasticsearch (see [TESTING.md](TESTING.md)) |
| `architecture/` | C4 diagrams and the ADRs |
| `design/` | The design mockup (`mockup.src.html` is the readable source, `mockup.html` is the built page with images inlined) |
| `example-lists/` | Handwritten lists to try |

## Example lists

`example-lists/` has nine handwritten Christmas lists to try the OCR on, in six languages.

| File            | Language   | Source                                                                   |
| --------------- | ---------- | ------------------------------------------------------------------------ |
| `aarav-hi.png`  | Hindi      | Generated with help from Claude                                          |
| `emily-en.png`  | English    | Generated with help from Claude                                          |
| `frank-en.jpg`  | English    | Photograph of a handwritten letter, with its location and camera metadata removed |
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

**There is no authentication.** Anyone who can reach the app can browse every list (the All lists page and its name search make this easy), see every photo and trigger paid OCR calls. Run it only on localhost or a network you trust. Don't expose it with a tunnel such as ngrok, and don't deploy it as it is. This is a deliberate choice for a demo that isn't meant for production: see [ADR-003](architecture/adr-003-no-authentication-for-a-demo.md).

Photos are re-encoded in the browser before they are uploaded, which removes the metadata a phone adds, such as where the photo was taken. If you add a photo to `example-lists/` yourself, strip it first (for example `jpegtran -copy icc -outfile clean.jpg original.jpg`), because this repository is public and a phone photo can carry its GPS location.

This app is for demo purposes only. Ensure that you only run it locally. Delete old lists when you are done. A list and its photo are one document, so deleting a list, for example with a `delete_by_query` on `christmas-lists`, removes its photo too. Or remove everything with `npm run cleanup-es` (see below).

## Cleanup

Delete the `christmas-lists` index and the inference endpoints that `setup-es` created:

```bash
npm run cleanup-es -- --dry-run   # preview what would be deleted
npm run cleanup-es                # asks you to confirm with Y or N (y or yes)
```

Options: `--yes` skips the prompt (required when not in an interactive terminal), and `--keep-endpoints` deletes only the data. Preconfigured endpoints (IDs starting with `.`) are managed by Elastic and are never deleted.

Earlier versions also created a `toys` index and had a `seed-toys` script. Nothing uses that index now, and `cleanup-es` no longer touches it, so delete it yourself if your cluster has one (`DELETE toys` in Kibana Dev Tools).