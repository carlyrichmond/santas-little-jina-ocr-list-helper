# JinaBells architecture

Contains the C4 diagrams (rendered by GitHub via Mermaid) and links to the architecture decision records (ADRs) that evaluate the design.

The picture of the system context that the README shows is [`screenshots/c4-system-context.png`](../screenshots/c4-system-context.png), drawn from [`design/c4-system-context.html`](../design/c4-system-context.html) with `npm run render-c4`. When the architecture changes, update it together with the Mermaid diagrams below (the `verify` skill has the checklist).

## Overview

Architecturally, it comprises of the following components:

1. A simple Next.js web app
2. A set of scripts to set up and clean up the Elasticsearch inference endpoints and index

## C4 level 1: System context

```mermaid
C4Context
  title JinaBells - System context

  Person(santa, "Santa / elf", "Photographs or uploads a child's handwritten Christmas list")
  System(app, "JinaBells", "Next.js web app that transcribes handwritten lists and stores them with the original photo")
  System_Ext(elastic, "Elastic (Cloud Hosted 9.6+ or Serverless)", "Stores lists and runs OCR and embeddings through the Elastic Inference Service (EIS)")

  Rel(santa, app, "Uses", "HTTPS, camera access")
  Rel(app, elastic, "Indexes lists, streams OCR, searches lists", "HTTPS, API key")
```

## C4 level 2: Containers

```mermaid
C4Container
  title JinaBells - Containers and connectivity to Elastic

  Person(santa, "Santa / elf", "Uses the app on a phone or laptop")

  System_Boundary(app, "JinaBells (Next.js 16, Node runtime)") {
    Container(ui, "Web UI", "React 19, App Router", "All lists page (server-rendered, state in the URL), camera capture, upload, client-side resize to 2048px JPEG, the photo beside a streaming transcript with edit and retry")
    Container(api, "API route handlers", "Next.js /app/api/lists/**", "Create list, get list and recent lists, serve image, claim and run OCR, relay the stream as SSE, patch transcript, confirm transcript")
  }

  System_Boundary(elastic, "Elastic deployment (9.6+ or Serverless)") {
    ContainerDb(lists, "christmas-lists", "Elasticsearch index", "child_name, status, ocr_markdown, confirmed_at, ocr_semantic (semantic_text, written only on confirm), image_data (base64) and image_content_type, items (planned). One document per list, photo included. The photo is never returned with the list")
    Container(ocr, "document_extraction endpoint", "EIS: .jina-reader (jina-ocr-v1)", "Image to Markdown transcript, streamed")
    Container(embed, "embedding endpoint", "EIS: .jina-embeddings-v5-text-small (default)", "Embeds confirmed transcripts (ocr_semantic)")
  }

  System_Boundary(tooling, "Setup tooling (run by the developer, not part of the app flow)") {
    Container(setup, "Setup and cleanup scripts", "tsx", "setup-es and cleanup-es create or delete the endpoints and the index")
  }

  Rel(santa, ui, "Uses", "HTTPS")
  Rel(ui, api, "POST /api/lists, GET image, PATCH transcript, POST confirm", "JSON")
  Rel(ui, api, "GET /api/lists/{id}/ocr", "SSE (EventSource)")
  Rel(ui, lists, "GET /lists?q&status&page: the server component searches directly (ADR-004)", "@elastic/elasticsearch, API key")
  Rel(api, lists, "index, get, update (optimistic concurrency), search", "@elastic/elasticsearch, API key")
  Rel(api, ocr, "POST /_inference/document_extraction/{id}/_stream", "Base64 image in, SSE out")
  Rel(setup, ocr, "Check or create endpoint", "REST")
  Rel(setup, embed, "Create endpoint", "REST")
  Rel(setup, lists, "Create the mapping, delete on cleanup", "REST")
  Rel(lists, embed, "semantic_text inference when a transcript is confirmed", "internal")

  UpdateLayoutConfig($c4ShapeInRow="2", $c4BoundaryInRow="3")
```

### OCR request flow

1. The browser resizes the photo and `POST`s it with the child's first name. The server writes one document to `christmas-lists` holding the name and the photo, with status `pending`. Elasticsearch generates the document's ID (the app supplies none) and the server returns it.
2. The list page opens an `EventSource` on `/api/lists/{id}/ocr`, and shows the original photo above the transcript so the two can be compared. The photo is served by its own route, never returned with the list.
3. The handler claims the list (`pending` to `processing`) using `if_seq_no` and `if_primary_term`, so only one request runs OCR. The claim reads only the small list fields, never the photo.
4. Now that it holds the claim, it reads just the two photo fields from the document (not before, so a request that loses the race never reads them) and sends the photo to the `document_extraction` endpoint as base64.
5. It relays the stream to the browser as `delta` events, then stores the transcript and sets status `done`. Nothing is embedded yet.
6. The person can edit the transcript (`PATCH /api/lists/{id}`). An edit replaces `ocr_markdown` and, in the same update, clears `confirmed_at` and removes `ocr_semantic`.
7. The person presses **Confirm transcript** (`POST /api/lists/{id}/confirm`). The request carries the transcript the person is looking at. The handler reads the list and, if it is `done` and its stored transcript equals the one sent (otherwise 409, nothing written, even if the list is already confirmed with different text), then returns the existing confirmation if there is one (a double click stays idempotent), else writes `ocr_semantic` (the text it read) and `confirmed_at` in one update guarded by `if_seq_no` and `if_primary_term`. Elasticsearch embeds the text with the embedding endpoint as part of that write. An edit in between gives 409 (unless a concurrent confirm already won for the same text, which counts as success), and an embedding failure gives 502 with the transcript untouched. This is the only step that embeds, and `ocr_semantic` is never returned by any API.

The request body is `{ input: [{ content: { type: 'image', format: 'base64', value: 'data:<type>;base64,<data>' } }] }`, and each response frame is `{ document_extraction: [{ content, format: 'markdown', metadata }] }`, ending with `[DONE]`. Both are confirmed against a live `.jina-reader` endpoint (see `buildOcrBody` and `extractDelta` in `lib/ocr.ts`). In testing, the endpoint sent the whole transcript as a single event after about 2 to 3 seconds, so the browser sees one `delta` rather than text arriving token by token. Only short lists were tried.

### All lists flow

`/lists` is a server component. It parses `q`, `status` and `page` from the URL, and runs one search on `christmas-lists` for the rows, the pager total and every filter count (`post_filter` plus `filters` and `global` aggregations), 20 rows to a page. The search box, filters and pager are plain form and links, so there is no client JavaScript. It never returns the photo or `ocr_semantic`. See [ADR-004](adr-004-server-side-list-search-and-paging.md) for the choices and limits (leading wildcard on `child_name`, a 10,000 result window).

## Architecture decisions

| ADR | Title | Status |
|---|---|---|
| [ADR-001](adr-001-thin-backend-over-elasticsearch.md) | Keep Next.js as a thin backend over Elasticsearch | Accepted. The image split it also proposed was implemented, then reversed |
| [ADR-002](adr-002-semantic-text-vs-image-embeddings.md) | Make lists searchable with `semantic_text` on the OCR transcript and a separate lexical field | Proposed |
| [ADR-003](adr-003-no-authentication-for-a-demo.md) | No authentication or password gate, because this is a demo that is not intended for production | Accepted |
| [ADR-004](adr-004-server-side-list-search-and-paging.md) | List, search, filter and page lists on the server in one Elasticsearch search, with the state in the URL | Accepted |
| [ADR-005](adr-005-playwright-container-for-ci-browsers.md) | Run the CI browser tests in the Playwright container image, not with apt installs on the runner | Accepted |
