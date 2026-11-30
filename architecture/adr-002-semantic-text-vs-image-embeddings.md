# ADR-002: Make lists searchable with `semantic_text` on the OCR transcript and a separate lexical field

[Back to the architecture overview](ARCHITECTURE.md)

**Status:** Proposed
**Date:** 2026-11-30
**Deciders:** Carly Richmond

## Context

Today a finished list is stored with its transcript in `christmas-lists.ocr_markdown`, a plain `text` field. The photo is stored in the same document, as fields that are never returned with the list or searched (ADR-001, as amended). Nothing can search it semantically, and the only lexical option is a `match` on that one field. We want vector search and lexical search over what children asked for.

Two things can be turned into vectors:

1. **The OCR transcript**, using a `semantic_text` field. Elasticsearch chunks the text, calls the inference endpoint, stores the vectors and embeds the query at search time.
2. **The image itself.** The `embedding` task type on a multimodal endpoint (for example `.jina-embeddings-v5-omni-nano`) accepts images, so we could embed the photo directly.

We hold the image and OCR is imperfect, so the second option deserved a proper look. This ADR records that evaluation and the choice.

In Elasticsearch terms, `semantic_text` is the field type and `semantic` is the query that runs against it.

## Assumptions

- **Demo scale, disposable data.** The indices can be deleted and recreated with `setup-es --recreate`. There are no existing lists to migrate, so no backfill script and no "add the field to an existing index" logic.
- **`semantic_text` does not serve lexical search.** It stores embeddings of the text, not an inverted index, so BM25 and exact-term matching need a separate `text` field. I have not tested lexical queries against a `semantic_text` field. Treat this as an assumption.
- **A single write is acceptable.** The embedding is produced in the same write that stores the transcript. If the embedding service is down, that write fails, the list is marked failed and a retry runs paid OCR again. That risk is accepted for a demo.
- **The lists are multilingual handwriting.** The sample lists cover English, French, Spanish, Italian, Portuguese and Hindi, so semantic search has to work across languages.
- **Transcripts can be corrected.** The UI lets a person edit the transcript, and an edit should update the search index.

## Decision

Store the OCR transcript twice, in two fields, in `christmas-lists`:

| Field | Type | Purpose |
|---|---|---|
| `ocr_markdown` | `text` | Lexical search (BM25) and exact terms such as names and brands. Also what the UI shows and edits. Copies into `ocr_semantic` via `copy_to`. |
| `ocr_semantic` | `semantic_text` | Vector search. `inference_id` comes from `ES_EMBED_INFERENCE_ID`. |

- **Embedding model:** `.jina-embeddings-v5-text-small`, named explicitly in the mapping. It is a preconfigured `text_embedding` endpoint with 1024 dimensions, so no custom endpoint has to be created. On this cluster it is also what a `semantic_text` field resolves to when you give no `inference_id`.
- **Write path:** one write, using `copy_to`. A corrected transcript is re-embedded automatically.
- **Search:** semantic search by default, with lexical and hybrid (`rrf`) modes, and an optional rerank stage (`.jina-reranker-v3`).
- **Image embeddings: not adopted.** The image stays a stored photo. If OCR failures for a script that matters become a real problem, a separate `dense_vector` field is the follow-up (see Consequences).
- **Migration:** none. Recreate the indices.

## Options considered

### Option A: `semantic_text` on the transcript, plus a separate lexical field (chosen)

| Dimension | Assessment |
|-----------|------------|
| Complexity | Low: one extra field and the `semantic` query. Chunking, inference and query-time embedding are handled by Elasticsearch |
| Cost | One embedding call per list, and one per transcript edit |
| Quality | Good wherever OCR is good. Bounded by OCR quality |
| Benefits from human edits | Yes |

**Pros:** Simplest to build and operate. Uses the transcript the UI already shows and lets people correct. Keeps exact-match search for names and brands. No custom endpoint to create.
**Cons:** Inherits every OCR mistake. A list whose OCR came out as gibberish is invisible to it until someone corrects the transcript.

### Option B: Embed the image into a `dense_vector` field (not adopted)

| Dimension | Assessment |
|-----------|------------|
| Complexity | Medium: an explicit inference call per list, a vector field, and a client-side call to embed each query for the kNN search |
| Cost | One image embedding per list (290 to 720 ms measured), and about 75 ms to embed each query |
| Quality | Independent of OCR, and it matches drawings and stickers. Weaker than the transcript on text-heavy lists |
| Benefits from human edits | No: correcting the transcript does not change the vector |

**Pros:** Recovers lists OCR cannot read, and captures visual content that no transcript contains.
**Cons:** `semantic_text` cannot hold an image (it returned `400 Invalid object value format` when tried), so none of its machinery applies and we would own the inference call, the vector field and the query-time embedding. Drawings are a minor signal for this app.

### Option C: Both, fused (not adopted now)

**Pros:** Covers the weaknesses of each signal.
**Cons:** The most moving parts. In the experiment, rank fusion alone did not beat the best single signal. The gains came from the reranker.

### Option D: `semantic_text` only, no lexical field (rejected)

**Pros:** One field.
**Cons:** No exact-term matching for names and brand words such as "Tamagotchi" or "L.O.L", and no way to explain why a result matched. The transcript is already stored as `text` today, so keeping it as the lexical field costs nothing extra.

### Option E: Lexical only (rejected)

English queries against French, Spanish, Italian, Portuguese and Hindi lists matched only 3 of 15 wish queries.

## Experiments

Both used a throwaway index on the Serverless project, deleted afterwards. The numbers are directional only.

### Experiment 1: which signal finds what

**Setup.** The 8 lists in `example-lists/`: one each in English, Portuguese, Italian, Spanish and Hindi, and three in French. Images were prepared as 2048px JPEGs, as the app does. Embeddings used `.jina-embeddings-v5-omni-nano`. The reranker was `.jina-reranker-v3`. OCR used the app's own `streamOcr`.

**Ground truth.** I wrote it by looking at each image, not from the OCR text, because the OCR text is what is under test:

| List | What the child actually asked for |
|---|---|
| `emily-en` | art set with glitter pens, hamster, roller skates, book about space |
| `ines-pt` | pink bicycle, paint box, roller skates, unicorn plush |
| `lea-fr` | slime kit, dinosaur book, glitter markers, kitten |
| `matteo-it` | football, building bricks (spaceship), telescope |
| `pablo-es` | basketball, magic set, paint box, roaring dinosaur |
| `luna-fr` | L.O.L dolls, tattoo parlour, tamagotchi, magic box, Harry Potter items, Disney guessing game |
| `aarav-hi` | cricket bat, colouring book, remote-control car, puppy |
| `rafael-fr` | no specific wishes ("surprises"); the card has stickers of a husky, a fox on a snowmobile, a polar bear and sloths |

**Queries.** 15 "wish" queries (`cricket bat`, `dinosaur`, `roller skates`, `kitten`, `Harry Potter` and so on), each with its relevant lists. Two "visual-only" queries whose answer appears only in drawings or stickers: `a sloth` (`rafael-fr`) and `snow globe` (`luna-fr`). MRR is the mean reciprocal rank of the first relevant list.

**Results.**

| System | MRR (wish) | Top-1 | Top-3 | MRR (visual-only) | Median latency |
|---|---|---|---|---|---|
| A. Lexical on OCR text | 0.20 | 3/15 | 3/15 | 0.00 | 20 ms |
| B. `semantic_text` on OCR text | 0.64 | 8/15 | 10/15 | 0.15 | 86 ms |
| C. Image embedding | 0.62 | 7/15 | 10/15 | 0.63 | 27 ms, plus about 75 ms to embed the query |
| D. Hybrid A + B | 0.58 | 6/15 | 10/15 | 0.15 | 93 ms |
| E. Hybrid A + B + C | 0.57 | 6/15 | 11/15 | 0.23 | 86 ms |
| F. Hybrid A + B + C, reranked | 0.90 | 13/15 | 14/15 | 0.38 | 205 ms |

**What stood out**

- **The transcript and the image fail in different places.** On the Hindi list, OCR produced Bengali-script gibberish, so `cricket bat` ranked that list 6th for B but 1st for C, and `remote control car` ranked it 8th for B and 1st for C. On text-heavy lists B did better: `unicorn plush toy` was 3rd for B and 7th for C, `colouring book` 4th and 8th, `basketball` 2nd and 4th.
- **The OCR failure is not a settings problem.** The `ocr` and `pdf+` presets gave the same Bengali-script text for the Hindi list.
- **Image vectors see the pictures.** `snow globe` ranked first for C and 6th for B.
- **Lexical search is weak on a multilingual corpus.** It only found terms that were the same word in the list's language, such as `hamster`, `roller skates` and `Harry Potter`.
- **Plain rank fusion did not help.** D and E were both below B on top-1 hits (6/15 against 8/15) and on MRR (0.58 and 0.57 against 0.64). Adding a weak retriever pulled good results down.
- **The reranker helped most**, but see the caveat below.
- **`semantic_text` cannot take an image.** That is a hard constraint on option B, not a preference.

**Caveats.** There are only 8 lists and 17 queries, written and judged by one person. One query is worth about 0.07 of top-1, so B (0.64) and C (0.62) are indistinguishable. The rank window (8) was the whole corpus, so F measures the reranker's quality and not the pipeline's ability to find candidates. The reranker scores the OCR text, so I don't know why it ranked the Hindi list first for `cricket bat`; I didn't investigate. Real cost is unmeasured.

### Experiment 2: which embedding endpoint

The same eight lists, `semantic` queries only, on every Jina text-capable endpoint. 15 English queries, plus 8 queries written in the lists' own languages (for example `un chaton`, `una bicicleta rosa`, `un pallone da calcio`, and the Hindi `क्रिकेट बैट`).

| Endpoint | Task type | Dimensions | English MRR | English top-3 | Native-language top-1 | Median query latency |
|---|---|---|---|---|---|---|
| `.jina-embeddings-v5-omni-nano` | `embedding` | 768 | 0.64 | 10/15 | 7/8 | 87 ms |
| `.jina-embeddings-v5-text-nano` | `text_embedding` | 768 | 0.64 | 10/15 | 7/8 | 77 ms |
| `.jina-embeddings-v5-omni-small` | `embedding` | 1024 | 0.72 | 12/15 | 6/8 | 86 ms |
| **`.jina-embeddings-v5-text-small`** | `text_embedding` | 1024 | 0.72 | 12/15 | 6/8 | 84 ms |
| `.jina-embeddings-v3` | `text_embedding` | 1024 | 0.79 | 11/15 | 6/8 | 207 ms |

- **Omni and text models gave identical rankings** at the same size, query for query. The multimodal variants cost nothing in text quality, so there is no quality reason to prefer one family.
- **Small beat nano on English** by about two top-3 hits, and lost one native-language top-1. That is within noise.
- **`jina-embeddings-v3` is older and slower.** It had the highest English MRR but 207 ms median latency and lower top-3 recall.
- **The default is already a Jina text model.** A `semantic_text` field with no `inference_id` resolved to `.jina-embeddings-v5-text-small` on this project. Naming it explicitly protects us if that default changes.
- **Cross-lingual queries work.** Eight native-language queries mostly ranked the right list first, apart from the Hindi list, where OCR had already failed.

**Caveat.** The same small corpus applies, so the model differences amount to a handful of queries.

## Trade-off analysis

For text-heavy lists, which is what this app handles, the transcript is the better signal. It costs less to build, benefits from correction and uses machinery Elasticsearch provides. The image signal wins only where OCR fails or where the answer is a drawing. In this corpus that was one list of eight, but it shows how an OCR failure makes a list unsearchable.

The decision rests on build effort now against robustness later. Adding image vectors in the first release means taking on the complexity of option B for a benefit that is currently one list. Leaving them out keeps the first release small, and a person can correct a bad transcript, which re-embeds the text. Adding the image signal later needs a new field, one inference call in the write path and one more retriever, so deferring it is cheap.

The separate lexical field is needed because `semantic_text` is not assumed to serve lexical queries, and it costs nothing extra because the transcript is already stored as `text`.

Rank fusion alone did not outperform the best single signal here. I would not assume that "hybrid" is automatically better. The default should be semantic search, with lexical and hybrid modes available and an optional rerank.

## Consequences

- **Easier:** search over transcripts, including corrected ones, with one extra field and the `semantic` query. No custom endpoint to create, because the preconfigured one is used. The `toys` index can share the same endpoint, so list wishes and toys live in one vector space for the planned toy matching.
- **Harder:** lists whose OCR fails, such as the Hindi example, are invisible to search until someone corrects the transcript. A failed embedding fails the write that saves a finished list (accepted above).
- **Changes with the model:** switching from `omni-nano` to `text-small` means recreating the `toys` index, because its `semantic_text` field is tied to the endpoint.
- **Revisit:** add a `dense_vector` image field when OCR failures for a script that matters become a real problem. Re-run these experiments on a larger corpus. Check whether a partial update re-embeds an unchanged transcript, and whether semantic highlighting works for snippets. Neither was verified. Test the assumption that `semantic_text` cannot serve lexical search. Consider a language-aware analyzer for the lexical field if the lists are mostly one non-English language.
- **Unmeasured:** real inference cost per list and per query.

## Action items

1. [ ] Add `ocr_semantic` (`semantic_text`, `inference_id` from `ES_EMBED_INFERENCE_ID`) to the `christmas-lists` mapping in `setup-es.ts`, with `copy_to` from `ocr_markdown`. Apply it with `setup-es --recreate`. No migration or backfill.
2. [ ] Change the default embedding endpoint to the preconfigured `.jina-embeddings-v5-text-small` in `lib/es.ts` and `.env.example`. Make `setup-es` fail early if the endpoint is missing, because index creation does not check it. Recreate the `toys` index.
3. [ ] Add a `GET /api/search` route with `semantic`, `lexical` and `hybrid` modes and an optional rerank.
4. [ ] Add a search box and results to the home page.
5. [ ] Tests: unit for the query builder and the search route, component tests for the UI, and an opt-in live test that checks lexical, semantic and cross-lingual queries against known expectations.
6. [ ] Update the README, `ARCHITECTURE.md` and `TESTING.md`.
7. [ ] Save the evaluation script and ground truth so the experiments can be re-run on a larger corpus.
