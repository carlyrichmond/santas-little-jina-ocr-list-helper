---
name: verify
description: How to run and drive JinaBells (Next.js app plus setup scripts) against a live Elasticsearch cluster to verify a change. Use when asked to verify, run, or smoke-test the app, the OCR flow, or the setup-es and cleanup-es scripts. Also use before committing any change to the architecture (routes, Elasticsearch indices or endpoints, pages, external services, technologies): it lists the diagrams that must be updated with it.
---

# Verifying JinaBells

There is no browser test and no mock mode: the OCR path only means something against a live cluster with a
`document_extraction` endpoint (`.jina-reader`). Observe it at the API and the CLI, not by calling `lib/*` directly.

## Before anything: env gotcha

Variables already exported in the shell **win over `.env`** (Node's `--env-file` and Next.js don't override them).
A stale `ES_URL` or `ES_API_KEY` sends everything to the wrong cluster (symptom: `ENOTFOUND` on an old hostname).
Check `printenv ES_URL`, or prefix commands with `env -u ES_URL -u ES_API_KEY -u ES_OCR_INFERENCE_ID -u ES_EMBED_INFERENCE_ID`.
Use a shell function for that prefix, not a variable (zsh won't word-split it).

## App (API surface)

- The user usually already has `npm run dev` on port 3000. A second `next dev` for this directory refuses to start,
  so check `curl -s -o /dev/null -w '%{http_code}' localhost:3000/api/lists` first and drive that one (it hot-reloads).
- Create a list: `POST /api/lists` with `{"childName","source":"upload","image":{"base64","contentType":"image/jpeg"}}`
  (the browser always re-encodes to JPEG; `sips -s format jpeg x.png --out x.jpg` does the same).
- Run OCR: `curl -N localhost:3000/api/lists/<id>/ocr`. Expect `event: delta` then `event: done`, then `GET /api/lists/<id>` shows `status: done`.
- Confirm a transcript: `curl -X POST -d '{"ocr_markdown":"<exact current transcript>"}' localhost:3000/api/lists/<id>/confirm` (body required, 400 without it, 409 if the text differs from the stored one, even on an already confirmed list; confirming again with the same text returns the existing `confirmed_at`) returns `{confirmed_at}` (409 if not `done`, 404 if unknown, 502 if the embedding failed). `PATCH /api/lists/<id>` with `{"ocr_markdown"}` un-confirms it again. `GET /api/lists/<id>` shows `confirmed_at` but never `ocr_semantic`; check that in the stored document (`GET <ES_URL>/christmas-lists/_doc/<id>`). The index needs the new mapping first (`setup-es --recreate`, or an additive `PUT /christmas-lists/_mapping`).
- Sample fixtures are in `example-lists/` (English and French transcribe well; the Hindi one does not).
- Worth probing: a blank 1x1 image (clean "No text could be read" failure), three simultaneous OCR requests on one
  list (exactly one runs OCR, the rest return the stored result), unknown id (404), malformed JSON (400).
- A list and its photo are one document in `christmas-lists` (`image_data`, `image_content_type`), but the API never returns the photo with the list. Check the stored document with `GET <ES_URL>/christmas-lists/_doc/<id>`, and the API with `GET /api/lists/<id>` (no photo) and `GET /api/lists/<id>/image` (the photo).
- Uploads don't wait for an index refresh, so `POST /api/lists` returns in a fraction of a second and the new list works by ID straight away, but the "Recent lists" search (`GET /api/lists`) can lag by a few seconds. Poll it rather than reading it once.
- To exercise the app without touching the user's dev server, copy the project to a scratch folder, symlink
  `node_modules`, and use `next build --webpack` then `next start -p <port>`. Turbopack can't follow a symlinked
  `node_modules`, and two servers can't share one project folder. Clear `ES_URL` and `ES_API_KEY` from the shell first
  (`env -u`), or the copy will talk to a stale cluster.
- Delete the test data afterwards: `DELETE <ES_URL>/christmas-lists/_doc/<id>`. Don't touch the user's own lists.

## CLI surface

- `npm run setup-es` is idempotent and safe. To exercise endpoint creation without touching the real endpoint, run it with
  `ES_EMBED_INFERENCE_ID=zz-verify-embed`, check the second run says `exists`, then delete that endpoint with
  `DELETE <ES_URL>/_inference/embedding/zz-verify-embed`.
- `npm run cleanup-es -- --dry-run` is safe. The Y/N prompt can be driven through a pty (`python3 pty.fork`), answering `n`.
  **Do not answer `y` against the user's cluster**: there is no safe target, it deletes `christmas-lists`.

## When the architecture changes: update both diagrams

Run this check before committing. If the change adds, removes or renames any of these, the diagrams must change in the same commit:

- an API route or page (`app/api/**`, `app/**/page.tsx`)
- an Elasticsearch index, an inference endpoint, or the Elasticsearch API the app calls (index, update, search, `_stream`)
- an external service, or a technology the app is built with
- anything an ADR in `architecture/` decides or amends about the above

There are **two** diagrams, and they say the same thing in different forms. Updating one and not the other is the usual mistake.

1. **The Mermaid C4 diagrams** in `architecture/ARCHITECTURE.md` (system context and containers), plus the flow sections under them and the ADR table. GitHub renders these. Keep box descriptions to a few words: Mermaid does not wrap C4 text, so a long description runs out of its box and the labels pile on top of it. Only draw what is built. Planned things are marked "(planned)".
2. **The system-context picture** `screenshots/c4-system-context.png`, which the README shows. Its source is `design/c4-system-context.html`. Never edit the PNG by hand.
   - Edit the three connection rows in the HTML: the arrow label and subtitle, and the Elastic chip (the Elasticsearch API it lands on). The comment at the top of the file says which numbers to keep in step. Today the rows are OCR (inference endpoint), Storage (Index API) and Search (Search API).
   - Render it with `npm run render-c4`. It needs Chromium (`npx playwright install chromium`, once). The script exits 1 if text overflows a chip or the padding in the Elastic card is uneven, so a failure is real. Fix the HTML, do not skip the check.
   - Then look at the PNG (read the file) and check it against `ARCHITECTURE.md`: the same connections, the same names, nothing planned.
   - Commit the HTML and the PNG together. Rendering the same HTML again must give the same file.

Check the README still describes the same routes, pages and project layout (its "What it does", "HTTP routes" and "Project layout" sections), because they usually change with the diagrams.

## Gotchas

- `document_extraction` needs an Enterprise-entitled org. A 404 on `.jina-reader` or a 403 `Not authorized to use this model` is an entitlement problem, not a code bug.
- The endpoint returns the whole transcript as one SSE event, so the browser sees a single `delta`.
- `embedding` endpoints serve the omni models; the text models (`jina-embeddings-v5-text-small`) are `text_embedding` and are rejected under `embedding`.
