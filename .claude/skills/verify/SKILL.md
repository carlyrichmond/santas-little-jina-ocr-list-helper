---
name: verify
description: How to run and drive JinaBells (Next.js app plus setup scripts) against a live Elasticsearch cluster to verify a change. Use when asked to verify, run, or smoke-test the app, the OCR flow, or the setup-es, cleanup-es and seed-toys scripts.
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
- Sample fixtures are in `example-lists/` (English and French transcribe well; the Hindi one does not).
- Worth probing: a blank 1x1 image (clean "No text could be read" failure), three simultaneous OCR requests on one
  list (exactly one runs OCR, the rest return the stored result), unknown id (404), malformed JSON (400).
- A list and its photo are one document in `christmas-lists` (`image_data`, `image_content_type`), but the API never returns the photo with the list. Check the stored document with `GET <ES_URL>/christmas-lists/_doc/<id>`, and the API with `GET /api/lists/<id>` (no photo) and `GET /api/lists/<id>/image` (the photo).
- Uploads don't wait for an index refresh, so `POST /api/lists` returns in a fraction of a second and the new list works by ID straight away, but the "Recent lists" search (`GET /api/lists`) can lag by a few seconds. Poll it rather than reading it once.
- Delete the test data afterwards: `DELETE <ES_URL>/christmas-lists/_doc/<id>`. Don't touch the user's own lists.

## Access gate (`proxy.ts`)

- With `APP_PASSWORD` set in the server's environment, every request needs `-u anyone:<password>`. Read it from `.env`
  without printing it: `-u "u:$(grep '^APP_PASSWORD=' .env | cut -d= -f2-)"`. A blank value means no password.
- Without a password, local requests pass and anything that looks remote gets a 503. To test as a "remote" client,
  add `-H 'X-Forwarded-For: 203.0.113.9' -H 'X-Forwarded-Host: abc.ngrok.app'`, or call the machine's LAN address.
- **Next.js adds `x-forwarded-for: ::1` and `x-forwarded-host: localhost:3000` to every request itself**, and never shows the
  real connecting address. A client can fake `Host` and `X-Forwarded-For`. That is why the rules in `lib/access.ts` need the
  password for every request when one is set. Don't write a check that treats those headers as proof of anything.
- To exercise it on a real server without touching the user's dev server, copy the project to a scratch folder, symlink
  `node_modules`, and use `next build --webpack` then `next start -p <port>`. Turbopack can't follow a symlinked
  `node_modules`, and two servers can't share one project folder.

## CLI surface

- `npm run setup-es` is idempotent and safe. To exercise endpoint creation without touching the real endpoint, run it with
  `ES_EMBED_INFERENCE_ID=zz-verify-embed`, check the second run says `exists`, then delete that endpoint with
  `DELETE <ES_URL>/_inference/embedding/zz-verify-embed`.
- `npm run cleanup-es -- --dry-run` is safe. The Y/N prompt can be driven through a pty (`python3 pty.fork`), answering `n`.
  **Do not answer `y` against the user's cluster**: there is no safe target, it deletes `christmas-lists` and `toys`.
- `npm run seed-toys` writes 20 docs to `toys` and is safe to re-run (verified live, 2026-11-30). Remove them again with the ids in `lib/toys.ts`, not a blanket delete.

## Gotchas

- `document_extraction` needs an Enterprise-entitled org. A 404 on `.jina-reader` or a 403 `Not authorized to use this model` is an entitlement problem, not a code bug.
- The endpoint returns the whole transcript as one SSE event, so the browser sees a single `delta`.
- `embedding` endpoints serve the omni models; the text models (`jina-embeddings-v5-text-small`) are `text_embedding` and are rejected under `embedding`.
