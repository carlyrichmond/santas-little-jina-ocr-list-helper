# ADR-004: List, search, filter and page lists on the server in one Elasticsearch search, with the state in the URL

[Back to the architecture overview](ARCHITECTURE.md)

**Status:** Accepted
**Date:** 2026-12-01
**Deciders:** Carly Richmond

## Context

The "All lists" feature (spec: `design/mockup.src.html`, "New feature: all lists (1 Dec)") adds a page at `/lists`. It shows every saved list, newest first, 20 to a page, with a search by child's name and a status filter whose buttons show counts: All, To review, Confirmed, Failed, Reading, Waiting. A separate heading shows the totals across every list.

Constraints:

- The page is a demo for talks and articles. It handles tens of lists, not millions (see [ADR-001](adr-001-thin-backend-over-elasticsearch.md)).
- Elasticsearch is the only store. There is no second database to query or cache.
- "To review" and "Confirmed" are not statuses. Both are `status: done`, split by whether `confirmed_at` exists ([ADR-002](adr-002-semantic-text-vs-image-embeddings.md)).
- `child_name` is mapped as `keyword`, with no analyzed subfield (`scripts/setup-es.ts`).
- The photo and `ocr_semantic` must never be returned. `LIST_FIELDS` in `lib/lists.ts` already enforces that through `_source_includes`.

This ADR is about the transcript-free listing and name search. Semantic and lexical search over the transcript is a separate feature, still proposed in ADR-002.

## Decision

**One server component, one Elasticsearch search per page view, and the URL as the only state.**

- `app/lists/page.tsx` is a server component (`force-dynamic`). It reads `q`, `status` and `page` from the URL, parses them with `parseListParams` (`lib/list-params.ts`), calls `searchLists` (`lib/lists.ts`) and renders. There is no client component and no client-side fetching. The search box is a plain `<form action="/lists">`, and the filters and pager are plain links built by `listsHref`. The page works with JavaScript off, and every state can be bookmarked, shared and reloaded.
- `parseListParams` makes the URL safe: unknown `status` falls back to `all`, `q` is trimmed and cut to 100 characters, and `page` is clamped to 1..500.
- `searchLists` does everything in one request:
  - the name search is the `query`: a case-insensitive `wildcard` on `child_name` with the value `*text*`, after `escapeWildcard` escapes `*`, `?` and `\`;
  - the status filter is a `post_filter`, so it narrows the hits but not the aggregations;
  - a `filters` aggregation on the query gives each button's count for the current search, and a `global` aggregation with the same `filters` gives the unsearched totals for the page heading;
  - `from`/`size` paging with `size` 20, `track_total_hits: true`, and `sort: created_at desc`.
- A page past the end (a stale link, or lists deleted since) redirects to the last page.

## Options considered

### Option A: Server component, URL state, one search with `post_filter` and aggregations (chosen)

| Dimension | Assessment |
|-----------|------------|
| Complexity | Low: one query function, two pure URL helpers, no client state |
| Cost | One search per page view |
| Scalability | Fine for a demo, bounded by the wildcard scan and the 10,000 window (see below) |
| Team familiarity | High: Next.js server components and Query DSL |

**Pros:** It matches the app's thin-backend design. The counts and the rows come from the same snapshot, so a button never says 3 while the table shows 4. Counts follow the search, so "Failed 0" is honest for "Emma". Unrecognised input cannot reach Elasticsearch. Nothing ships to the browser, and there is no loading state, no cache invalidation and no API route to secure.
**Cons:** Every keystroke-to-result is a full page navigation, so there is no search-as-you-type. Each page view runs two `filters` aggregations (six buckets each) as well as the hits, which is wasted work for the `overall` totals when nothing is searched. The heading and buttons can differ from the table by a moment if a list changes between renders, which is not a problem at this scale.

### Option B: A client component calling a new `GET /api/lists` search route

Rejected. It would add client JavaScript, loading and error states, and a second public, unauthenticated endpoint that lists every child's name, which ([ADR-003](adr-003-no-authentication-for-a-demo.md)) is the exposure already accepted. Search-as-you-type is the only real gain, and the spec does not ask for it. (The route handler at `GET /api/lists` that already exists is not used by this page.)

### Option C: Separate count queries, or a `bool` filter instead of `post_filter`

Rejected. Separate `_count` calls mean seven requests per page view, and they can disagree with the hits. A `bool` filter for the status would make every aggregation see only the selected status, so every button but the active one would read 0. `post_filter` is the standard fit for faceted counts.

### Option D: `wildcard` on the `keyword` field (chosen) versus `text` with an ngram analyzer, or `match` with fuzziness

| Dimension | Wildcard on `keyword` (chosen) | Ngram `text` subfield | `match` with `fuzziness` |
|-----------|-------------------------------|-----------------------|--------------------------|
| Mapping change | None | New subfield and analyzer, `setup-es --recreate` | New `text` subfield, `setup-es --recreate` |
| Matches "mm" in "Emma" | Yes (substring) | Yes | No, whole tokens only |
| Typo tolerance ("Emmma") | No | No | Yes, up to 2 edits |
| Cost at scale | A scan of every term in the field | Fast, larger index | Fast |
| Behaviour | Predictable, no scoring | Needs tuning (gram sizes, relevance) | Fuzzy hits can surprise |

A leading `*` wildcard cannot use the term index and visits every term in `child_name`. At tens or hundreds of lists that is invisible. It is chosen because it needs no mapping change (the existing index keeps working, which matters because there is no migration, see ADR-002's amendment), and because the sort is by date, not by score, so there is nothing for relevance to do. `case_insensitive: true` handles capitalisation. The search deliberately does not forgive typos, and the empty state says "Check the spelling".

`escapeWildcard` is needed because `*` and `?` in a person's search would otherwise act as wildcards (a search for `*` would match everything, and `?` patterns are slow). It is not an injection fix, since the value is a JSON field, not a query string.

### Option E: `from`/`size` paging (chosen) versus `search_after`

`from`/`size` lets the pager link straight to "Page 3" and back, which a URL-state design needs. `search_after` needs the sort values of the previous page, so it can only go forward from where you are, and makes deep links awkward. The price is the index's `max_result_window` of 10,000: Elasticsearch refuses a request whose `from + size` is above that. At 20 per page, page 500 is exactly `from` 9,980 + `size` 20, so `MAX_PAGE = 500` in `lib/list-params.ts` keeps every request inside the window. Page 501 and beyond are clamped to 500, and the redirect above lands on the last page that has rows.

That cap means lists beyond the 10,000th newest (or the 10,000th match) cannot be paged to, although they are counted. The counts and `total` stay correct because of `track_total_hits: true` (the default would stop counting at 10,000).

### Option F: Sort by `created_at` alone (chosen), or add an `_id` tiebreak

Two lists can share a `created_at` (the same millisecond, or a seeded batch), and without a tiebreak `from`/`size` paging may repeat or skip a row between them. An `_id asc` tiebreak would make the order total, but sorting on `_id` needs fielddata, which is off by default since Elasticsearch 8 (`indices.id_field_data.enabled`), so on a default cluster or Serverless the whole page could fail to load. A code review caught this, and the sort is `created_at` alone, as `recentLists` has always been. The cost is a rare swap of two same-millisecond lists across a page boundary, which a person creating lists by hand will not hit. If it ever matters, the fix is a `keyword` copy of the ID, written at creation, as the tiebreak. This was reasoned from the Elasticsearch defaults. The sort without `_id` was accepted by a live cluster (see action item 4), but the `_id` rejection itself was not reproduced.

## Trade-off analysis

The key trade is **simplicity and correct counts against scale and typing speed**. Everything that does not scale (the leading wildcard, `from`/`size`, the aggregations on every view) is chosen because it is the least code and needs no mapping change, and each has a clear limit and a named way out. Nothing here is hidden: the 10,000 window is a constant, the wildcard cost is in a code comment, and the typo-tolerance gap is in the empty-state copy.


## Mockup versus code

The code follows the mockup, with these differences to know about:

- **The whole row opens the list, through the name link.** Only the child's name is a link (one link per row for keyboard and screen readers), and CSS stretches it over the row (`.child a::after`), as the mockup describes.
- **All six filters always show**, with their counts, as in the mockup's desktop frame. (Its phone frames drop the last chips to save room. The code scrolls them sideways instead.)
- **Failed reason text** is the stored `error`. See [ADR-003's amendment](adr-003-no-authentication-for-a-demo.md#amendment-2026-12-01-the-all-lists-page-widens-what-an-anonymous-visitor-sees).
- On phones the table becomes stacked rows, with the source shown beside the date. The e2e tests check it at 375px.

## Consequences

- **Easier:** adding a filter (one entry in `LIST_FILTERS` and `FILTER_CLAUSES`), testing the URL parsing as pure functions, and explaining the page, since it is a list of links and one form.
- **Harder:** search-as-you-type, fuzzy or transcript search, and anything past the 10,000th row. Each page view does more work than a plain list.
- **Accepted risks:** the leading wildcard scans the field, a `from`/`size` window of 10,000, and no tiebreak for two lists created in the same millisecond.
- **Unchanged:** the photo and `ocr_semantic` are not returned (`_source_includes: LIST_FIELDS`).

## Revisit this decision if

- there are more than a few thousand lists, or the wildcard search is visibly slow (profile it): add a `text` subfield with an ngram analyzer, or a `search_as_you_type` field;
- people expect typo tolerance, or search in the transcript: that is ADR-002's lexical and semantic search, which would replace or sit beside this box;
- anyone needs to reach beyond page 500: switch to `search_after` with a point in time, and give up random page links;
- the page becomes search-as-you-type, which makes a client component and an API route worthwhile, and brings [ADR-003](adr-003-no-authentication-for-a-demo.md) back into view.

## Action items

1. [x] Add `parseListParams` and `listsHref` (`lib/list-params.ts`), `searchLists` and `escapeWildcard` (`lib/lists.ts`), `app/lists/page.tsx` and `components/AllLists.tsx`.
2. [x] Keep `MAX_PAGE` inside the 10,000 window and redirect a page past the end to the last page.
3. [x] Make the whole row open the list, as the mockup says.
4. [~] Run `searchLists` against a live cluster. Done once on 2026-12-01 against the developer's own cluster (6 lists, read-only): the request is accepted, an infix and upper-case name search match, `*` is taken literally, and the filter counts agree with the data. Not yet checked on Serverless or on a cluster with thousands of lists.
5. [ ] Record in `TESTING.md` how the wildcard escaping and the page clamp are tested.

## Change log

| Date | Change | Status after |
|---|---|---|
| 2026-12-01 | ADR written and accepted for the uncommitted All lists feature. `_id` tiebreak dropped after code review (fielddata is off by default). Request shape checked read-only against a live cluster. | Accepted |
