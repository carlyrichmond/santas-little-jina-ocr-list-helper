# JinaBells architecture

Contains the C4 diagrams (rendered by GitHub via Mermaid) and links to the architecture decision records (ADRs) that evaluate the design.

## Overview

Architecturally, it comprises of the following components:

1. A simple Next.js PWA
2. A set of scripts to set up and clean up the Elasticsearch inference endpoints and indices, and to seed a sample toy catalog

## C4 level 1: System context

```mermaid
C4Context
  title JinaBells - System context

  Person(santa, "Santa / elf", "Photographs or uploads a child's handwritten Christmas list")
  System(app, "JinaBells", "Next.js PWA that transcribes handwritten lists and stores them with the original photo")
  System_Ext(elastic, "Elastic (Cloud Hosted 9.6+ or Serverless)", "Stores lists and runs OCR and embeddings through the Elastic Inference Service (EIS)")

  Rel(santa, app, "Uses", "HTTPS, camera access")
  Rel(app, elastic, "Indexes lists, streams OCR, (planned) searches toys", "HTTPS, API key")
```

## C4 level 2: Containers

```mermaid
C4Container
  title JinaBells - Containers and connectivity to Elastic

  Person(santa, "Santa / elf", "Uses the app on a phone or laptop")

  System_Boundary(app, "JinaBells (Next.js 16, Node runtime)") {
    Container(ui, "PWA UI", "React 19, App Router", "Camera capture, upload, client-side resize to 2048px JPEG, the photo beside a streaming transcript with edit and retry")
    Container(api, "API route handlers", "Next.js /app/api/lists/**", "Create list, serve image, claim and run OCR, relay the stream as SSE, patch transcript")
  }

  System_Boundary(elastic, "Elastic deployment (9.6+ or Serverless)") {
    ContainerDb(lists, "christmas-lists", "Elasticsearch index", "child_name, status, ocr_markdown, image_data (base64) and image_content_type, items (planned). One document per list, photo included. The photo is never returned with the list")
    ContainerDb(toys, "toys (planned)", "Elasticsearch index", "Toy catalog with semantic_text field")
    Container(ocr, "document_extraction endpoint", "EIS: .jina-reader (jina-ocr-v1)", "Image to Markdown transcript, streamed")
    Container(embed, "embedding endpoint", "EIS: jina-embeddings-v5-omni-nano", "Embeddings for toy matching (planned flow)")
  }

  System_Boundary(tooling, "Setup tooling (run by the developer, not part of the app flow)") {
    Container(setup, "Setup, seed and cleanup scripts", "tsx", "setup-es and cleanup-es create or delete endpoints and indices, seed-toys loads a sample toy catalog")
  }

  Rel(santa, ui, "Uses", "HTTPS")
  Rel(ui, api, "POST /api/lists, GET image, PATCH transcript", "JSON")
  Rel(ui, api, "GET /api/lists/{id}/ocr", "SSE (EventSource)")
  Rel(api, lists, "index, get, update (optimistic concurrency), search", "@elastic/elasticsearch, API key")
  Rel(api, ocr, "POST /_inference/document_extraction/{id}/_stream", "Base64 image in, SSE out")
  Rel(setup, ocr, "Check or create endpoint", "REST")
  Rel(setup, embed, "Create endpoint", "REST")
  Rel(setup, lists, "Create mappings, delete on cleanup", "REST")
  Rel(setup, toys, "Create mappings, seed sample toys", "REST")
  Rel(toys, embed, "semantic_text inference at index and query time", "internal")

  UpdateLayoutConfig($c4ShapeInRow="2", $c4BoundaryInRow="3")
```

### OCR request flow

1. The browser resizes the photo and `POST`s it with the child's first name. The server writes one document to `christmas-lists` holding the name and the photo, with status `pending`.
2. The list page opens an `EventSource` on `/api/lists/{id}/ocr`, and shows the original photo above the transcript so the two can be compared. The photo is served by its own route, never returned with the list.
3. The handler claims the list (`pending` to `processing`) using `if_seq_no` and `if_primary_term`, so only one request runs OCR. The claim reads only the small list fields, never the photo.
4. Now that it holds the claim, it reads just the two photo fields from the document (not before, so a request that loses the race never reads them) and sends the photo to the `document_extraction` endpoint as base64.
5. It relays the stream to the browser as `delta` events, then stores the transcript and sets status `done`.

The request body is `{ input: [{ content: { type: 'image', format: 'base64', value: 'data:<type>;base64,<data>' } }] }`, and each response frame is `{ document_extraction: [{ content, format: 'markdown', metadata }] }`, ending with `[DONE]`. Both are confirmed against a live `.jina-reader` endpoint (see `buildOcrBody` and `extractDelta` in `lib/ocr.ts`). In testing, the endpoint sent the whole transcript as a single event after about 2 to 3 seconds, so the browser sees one `delta` rather than text arriving token by token. Only short lists were tried.

### Access control

`proxy.ts` runs `lib/gate.ts` on every request except static assets and the manifest. With `APP_PASSWORD` set, every request must sign in with it (HTTP Basic auth). Without a password, requests that look remote are refused, as a guard against exposing the app by accident. That guard reads headers a client can fake, so it is not a security boundary. See the README's Access section for why a request can't prove it is local.

## Architecture decisions

| ADR | Title | Status |
|---|---|---|
| [ADR-001](adr-001-thin-backend-and-separate-image.md) | Keep Next.js as a thin backend over Elasticsearch, and split the image out of the list document | Accepted, amended: the split was reversed |
| [ADR-002](adr-002-semantic-text-vs-image-embeddings.md) | Make lists searchable with `semantic_text` on the OCR transcript and a separate lexical field | Proposed |
