# ADR-001: Keep Next.js as a thin backend over Elasticsearch

*This ADR originally also proposed splitting the photo out of the list document. That was implemented and then reversed on 2026-11-30 (see the amendments and the change log), so the title now names only the decision that stands. The file was renamed to match.*

[Back to the architecture overview](ARCHITECTURE.md)

**Status:** Accepted. The thin-backend decision stands. The image split (action items 1 and 2) was implemented and then reversed on 2026-11-30: see the third amendment.
**Date:** 2026-11-30
**Deciders:** Carly Richmond

## Context

JinaBells is a demo app for talks and articles. It shows `document_extraction` with jina-ocr-v1 on EIS. It is run locally, handles a handful of lists, and is meant to be easy for readers to reproduce. The goal is to show that Elasticsearch can be the store and the inference gateway, not to build a scalable product. The OCR request and stream shapes are confirmed against a live `.jina-reader` endpoint. Other claims below about live behaviour, such as concurrency and timeouts, are not verified.

## Decision

Keep the overall architecture: browser, Next.js route handlers, Elasticsearch with EIS endpoints. Make one structural change: store the image in its own index (or document) instead of inside `christmas-lists`. Treat the remaining findings as optional.

> **Update 2026-11-30:** the structural change was implemented and then reversed. The photo is a field of the list document in `christmas-lists` again. The thin-backend decision above stands. See the third amendment.

## Options considered

### Option A: Next.js BFF, Elasticsearch as sole backend, image inside the list doc (the current design again, after the 2026-11-30 reversal)
| Dimension | Assessment |
|-----------|------------|
| Complexity | Low: one app, one external dependency |
| Cost | Lowest: no extra services |
| Scalability | Fine for a demo, weak for images (see consequences) |
| Team familiarity | High: TypeScript and Next.js |

**Pros:** Single dependency, so setup is `npm run setup-es`. The Elastic story stays clear. The API key never reaches the browser. Optimistic concurrency stops duplicate paid OCR runs. The route relays the endpoint's stream as SSE (today a single event, see the [OCR request flow](ARCHITECTURE.md#ocr-request-flow)).
**Cons:** Every status change rewrites the whole document including the base64 image.

### Option B: Option A plus a separate `christmas-list-images` index (recommended at the time, implemented, then reversed on 2026-11-30)
| Dimension | Assessment |
|-----------|------------|
| Complexity | Low: one more index, one more `get` |
| Cost | Same |
| Scalability | Better: list updates stay small, searches never touch image bytes |
| Team familiarity | High |

**Pros:** `update` in Elasticsearch reindexes the full document, so claim, done and release currently each rewrite the image (2 to 3 times per list). Splitting removes that. The `strict` lists mapping and `recentLists` no longer need `_source_excludes` workarounds. Deleting an image becomes independent of deleting the transcript.
**Cons:** Two writes on create. Cleanup and setup scripts need updating.

### Option C: Object storage (S3 or GCS) for images, URL in the document
**Pros:** Right answer for production. **Cons:** Adds a second service, credentials and a setup step, and breaks the "images stay in Elasticsearch" privacy statement in the README. Not worth it for a demo.

### Option D: Browser calls Elasticsearch directly
Rejected: it would expose the API key and remove the server-side concurrency control.

### Option E: Ingest pipeline runs OCR on index
Worth a quick check, not a recommendation. If an inference processor supports `document_extraction`, indexing the image would trigger OCR with no custom claim logic. It would lose the streamed relay to the browser. The endpoint currently sends the transcript as a single event, so the visible loss is small, but I haven't confirmed processor support.

## Trade-off analysis

For a demo, simplicity and clarity outweigh scale, so A or B beats C to E. B costs little and fixes the only issue that grows with usage. The claim/poll logic in the OCR route is more machinery than a single-user demo needs, but it is already written, tested, and prevents paying for duplicate OCR from React StrictMode or a double tab, so I would keep it.

## Other findings (not part of the decision)

1. **Enumerable private data.** `GET /api/lists` returns every list ID and child name, and `/api/lists/{id}/image` serves the photo to anyone who has the ID. There is no auth. README already says local-only, which is the right mitigation. If it is ever hosted, add auth or at least remove the public list. *(A shared-password gate was added on 2026-11-30 and removed the same day. See the change log. The app has no authentication. Decision: [ADR-003](adr-003-no-authentication-for-a-demo.md) accepts that for a demo.)*
2. **Setup/extract mismatch.** `ES_EXTRACT_INFERENCE_ID` is defined in `lib/es.ts` but nothing reads it, and `setup-es.ts` never creates a `chat_completion` endpoint. Either build the item extraction and add the endpoint, or remove the variable. *(Resolved 2026-11-30: the variable was removed from `lib/es.ts`, `.env.example` and the README.)*
3. **One API key for runtime and setup.** README lists runtime privileges only. Setup needs `manage_inference` and index creation. Suggest two keys or say so explicitly. *(Resolved: the README now lists the runtime and setup privileges separately. See action item 4.)*
4. **Image round trip.** Elasticsearch to Next.js to Elasticsearch to EIS moves the base64 image over the network twice per OCR run. The API reference says `format` can also be `url`, though not every model supports every format, and I haven't tried a URL for images. If it works, a signed or public image URL could remove the round trip.
5. **Planned toy flow.** `semantic_text` with `copy_to` is a good fit. When built, consider hybrid retrieval (semantic plus age and price filters) rather than semantic alone, since `age_min`, `age_max` and `price` are already mapped.

## Consequences

- **Easier:** list status updates and recent-list queries stay cheap and small; image lifecycle is independent. *(No longer applies: the split was reversed. See the third amendment for the current consequences.)*
- **Harder:** create is two writes and cleanup must handle both indices. *(No longer applies.)*
- **Revisit:** the OCR body and stream shapes if the endpoint changes (it is a technical preview), how longer lists stream, and auth if the app is ever deployed beyond localhost.

## Action items

Struck-through items were done and then reversed on 2026-11-30, so they describe work that is no longer in the code.

1. [x] ~~Add `christmas-list-images` (`image_data`, `image_content_type`) to `setup-es.ts` and `cleanup-es.ts`.~~ *(Done 2026-11-30, then reversed the same day and no longer in the code: see the third amendment.)*
2. [x] ~~Update `createList`, `getListWithImage`, `claimList` and the image route in `lib/lists.ts` and `app/api/lists/**`.~~ *(Done 2026-11-30, then reversed the same day and no longer in the code: see the third amendment.)*
3. [x] Resolve the `ES_EXTRACT_INFERENCE_ID` setup mismatch. *(Done 2026-11-30: the unused variable was removed.)*
4. [x] Document setup privileges separately from runtime privileges in the README.
5. [x] Replace the README "Architecture TODO" with the diagrams in [ARCHITECTURE.md](ARCHITECTURE.md) (the README now links there).

## Amendment (2026-11-30): relationship to ADR-002

*Written while the split was in place. The point about the searchable fields still holds. Everything about a separate image index was reversed by the third amendment.*

[ADR-002](adr-002-semantic-text-vs-image-embeddings.md) adds search over the transcript. It affects this decision in three ways:

- **Only the photo moves.** The split moves the base64 bytes (`image_data` and `image_content_type`) into `christmas-list-images`. The searchable fields from ADR-002, `ocr_markdown` (lexical) and `ocr_semantic` (`semantic_text`), stay in `christmas-lists`. Lexical, semantic and hybrid retrievers all query one index, and the image index is never searched.
- **Not a prerequisite for ADR-002.** Every update rewrites the whole document, image included, and search adds a little more writing. For a demo with disposable data, that cost is acceptable, so ADR-002 does not wait for this split. The split is still worth doing for the reasons above.
- **No migration needed.** This is a demo, so the indices are deleted and recreated with `setup-es --recreate`. Splitting the image out needs a new index and updated scripts and routes, but no reindexing of existing lists.

Items 1 and 2 of the action items above were implemented and later reversed (see the third amendment).

## Amendment (2026-11-30): not storing the photo was tried and reversed

*Partly superseded by the third amendment: the photo no longer lives in a separate index, so the statements below about `christmas-list-images` and deleting from two indices describe the design at that point in time, not the current one.*

The photo was removed from storage for a short time on 2026-11-30, then restored. The photo is stored in `christmas-list-images`, as decided above.

**What was tried.** The app stopped storing the photo and indexed only the text read from it. OCR ran inside the upload request (`POST /api/lists`), and only the transcript, the child's first name and timestamps were written to `christmas-lists`. That removed the image index, the image route, the OCR stream route, the claim logic and the `status` and `error` fields, because they only existed to read a stored photo back later. It was built and checked against the live cluster.

**Why it was reversed.** The photo is needed on the list page. Showing the original list beside the text that OCR returned lets a person check the OCR against it, which is the quality check this demo is for. A list page with only text can't do that.

**What the photo-less design would have meant.** It stays on record as an alternative:

- **Privacy:** no children's photos held in Elasticsearch, and deleting a list would remove everything.
- **Simpler:** a single index, no claim or stale-processing logic, and no way to leave a list half-read.
- **Slower upload:** OCR happens inside the request. One measured upload took about 6 seconds, including OCR and the index refresh.
- **No photo afterwards:** nothing to show on the list page or after a reload, and a retry needs the photo again from the form.
- **No duplicate-OCR protection:** nothing stops two tabs or a double submit paying for OCR twice.

**Consequences of keeping the photo**

- Deleting a list has to remove two documents. A `delete_by_query` on `christmas-lists` alone leaves the photo behind, so the README now says to delete from both indices, or use `npm run cleanup-es`.
- Lists uploaded while the photo-less version was live have a transcript but no photo and no `status`. They can't show a photo, and the page will try to read them again and fail with "List has no image". Re-upload them, or mark them done to keep the text.

## Amendment (2026-11-30): the photo is a field of the list document again

The image split was reversed. The photo is stored as two fields (`image_data` and `image_content_type`) of the list document in `christmas-lists`, as in Option A, and the `christmas-list-images` index was removed.

**Why.** A list and its photo as one document is a single source of truth. They can't be out of step, there is no orphan to clean up, deleting a list deletes its photo, and the scripts, mappings and docs deal with one index.

**What the split was meant to prevent, and how that is handled now**

- **Rewriting the photo on every update.** Elasticsearch rewrites the whole document on each update, so every status change (claim, done, release) and each transcript edit writes the photo again, about 1 MB. This is the original objection to Option A. It is accepted for a demo with a handful of lists. The expensive part, moving the photo over the network, is avoided: the claim and every list read ask only for an allowlist of the small fields (`LIST_FIELDS` in `lib/lists.ts`), and the photo is read on its own, only by the OCR route after it wins the claim and by the image route.
- **Photo leaking through the API.** The same allowlist means `GET /api/lists`, `GET /api/lists/{id}` and the home page never return the photo. Measured on the live cluster, the recent-lists response was 185 bytes for a list holding an 829 KB photo. The allowlist is derived from the `ListDoc` interface (`Record<keyof ListDoc, true>`), so adding a field to the interface without listing it is a compile error and the list can't drift.
- **Searchable fields.** `image_data` is a `binary` field and `image_content_type` is not indexed, so neither is searched. [ADR-002](adr-002-semantic-text-vs-image-embeddings.md) adds its search fields to the same index.

**Consequences**

- One index to create, delete and secure. The README's deletion advice is simple again: deleting a list deletes its photo.
- `setup-es` leaves an existing index alone, so the new mapping only took effect after `setup-es --recreate`. The cluster was recreated, which deleted four test lists.
- An index created by an earlier version has a different mapping and should be recreated.
- Uploads no longer ask Elasticsearch to wait for an index refresh (`refresh: 'wait_for'` was removed from `createList`). `POST /api/lists` dropped from 3 to 5 seconds to about 0.2 to 0.4 seconds. The list page reads by ID, which is real time, so it works immediately. The home page's "Recent lists" is a search and can lag by up to the refresh interval, about 5 seconds on Serverless.

## Change log

| Date | Change | Status after |
|---|---|---|
| 2026-11-10 | ADR proposed: keep Next.js as a thin backend over Elasticsearch, and split the photo out of the list document into its own index. (Original title: "Keep Next.js as a thin backend over Elasticsearch, and split the image out of the list document".) | Proposed |
| 2026-11-30 | Status set to Accepted. Amendment added for [ADR-002](adr-002-semantic-text-vs-image-embeddings.md): the searchable fields stay in `christmas-lists`, and the split is not a prerequisite for search. | Accepted |
| 2026-11-30 | Action items 1 and 2 implemented: the `christmas-list-images` index, `getListImage`, a claim that reads the photo late, and the image route. | Accepted |
| 2026-11-30 | The photo is no longer stored. The image index, image route, OCR stream route, claim logic and `status` and `error` fields are removed. OCR runs during the upload request and only the transcript is indexed. | Accepted, amended |
| 2026-11-30 | Reversed: the photo is stored again, in `christmas-list-images`, so the original list can be shown beside the OCR text for QA. The image index, image route, OCR stream route, claim logic and `status` and `error` fields are restored. The photo-less design is recorded in the second amendment as an alternative that was tried. | Accepted |
| 2026-11-30 | The image split reversed: the photo is a field of the list document in `christmas-lists` again, so there is one index and one source of truth. `christmas-list-images` and its code were removed, the lists API reads an allowlist of fields so the photo is never returned with a list, and the Elasticsearch indices were recreated with `setup-es --recreate`. | Accepted, split reversed |
| 2026-11-30 | Action item 3 done: the unused `ES_EXTRACT_INFERENCE_ID` setting was removed from `lib/es.ts`, `.env.example` and the README. | Accepted, split reversed |
| 2026-11-30 | Follow-ups to the single-index design: the field allowlist is derived from the `ListDoc` interface so it can't drift, and uploads no longer wait for an index refresh (about 0.3 s instead of 3 to 5 s; "Recent lists" can lag by a few seconds). | Accepted, split reversed |
| 2026-11-30 | Finding 1 mitigated: an optional password gate (`proxy.ts`, `lib/access.ts`). With `APP_PASSWORD` set, every request needs it. Without one, requests that look remote are refused as a guard against mistakes. The gate was checked against a real Next.js server, which showed that Next adds `x-forwarded-for` itself and never exposes the connecting address, so a "local requests skip the password" rule was dropped as spoofable. | Accepted, split reversed |
| 2026-11-30 | The password gate was removed (`proxy.ts`, `lib/access.ts`, `lib/gate.ts`, `APP_PASSWORD`). Finding 1 is open again: the app has no authentication, and the README now says so plainly and no longer suggests a public tunnel. What building it showed, for anyone who tries again: Next.js adds `x-forwarded-for: ::1` and `x-forwarded-host` to every request itself, never exposes the connecting address, and passes a client's `Host` and `X-Forwarded-For` through untouched, so a check that treats those headers as proof of a local request can be faked. Only a password required on every request is real protection. | Accepted, split reversed |
| 2026-11-30 | Finding 1 accepted rather than fixed: [ADR-003](adr-003-no-authentication-for-a-demo.md) records that the app has no authentication, because it is a demo that is not intended for production. | Accepted, split reversed |
