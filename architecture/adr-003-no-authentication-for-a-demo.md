# ADR-003: No authentication or password gate, because this is a demo that is not intended for production

[Back to the architecture overview](ARCHITECTURE.md)

**Status:** Accepted
**Date:** 2026-11-30
**Deciders:** Carly Richmond

## Context

JinaBells is a demo app for talks and articles. It is meant to be cloned, run on a laptop against an Elastic deployment you control, and read. It is not a product, and nothing about it is intended to run in production.

It has no authentication, so anyone who can reach it can:

- list every list ID and child name (`GET /api/lists`) and fetch any list;
- fetch any photo of a child's handwriting (`GET /api/lists/{id}/image`);
- upload a photo and start a paid OCR call (`POST /api/lists`, `GET /api/lists/{id}/ocr`).

This was recorded as a finding in [ADR-001](adr-001-thin-backend-over-elasticsearch.md) ("Enumerable private data"), and a tech-debt review of 2026-11-30 scored it the highest risk of any item (5 out of 5). That review also noted that the README used to suggest putting a public tunnel such as ngrok in front of the app, which would expose those capabilities to the internet.

An optional shared-password gate was built to address it, and then removed. This ADR records why the decision is to have no gate at all.

## Decision

**The app has no authentication and no password gate.** It is a simple demo, and it is not intended for production use.

Instead of a gate, the risk is handled by saying so plainly and by keeping the setup disposable:

- The README states that there is no authentication, that the app must only be run on localhost or a network you trust, and that it must not be exposed with a tunnel or deployed as it is.
- The README lists the API-key privileges the app needs, suggests a separate key for the setup scripts, and tells people to delete their lists when they are done, with `npm run cleanup-es` to remove every list and photo. `TESTING.md` advises a throwaway deployment for the live-cluster tests.

## Options considered

### Option A: No authentication, with a clear warning (chosen)

| Dimension | Assessment |
|-----------|------------|
| Complexity | None: nothing to build, test or explain |
| Cost | None |
| Protection | None beyond keeping the app on a machine you control |
| Fit for a demo | High: readers can run it with no setup beyond Elasticsearch |

**Pros:** The demo stays easy to read and reproduce, and the code teaches what it is meant to teach (Elasticsearch as the store and the inference gateway) without an unrelated security layer. A security feature that looks complete in a demo risks being copied into something real as if it were enough.
**Cons:** Anyone who can reach the app can see everything and spend money. The only protection is that people follow the warning.

### Option B: A shared password for the whole app (built, then removed)

An optional `APP_PASSWORD` was checked by `proxy.ts` on every request, using HTTP Basic auth and a constant-time comparison. It was implemented in commit `4f02b94`, verified against a real production build, and removed in `d02ef95`.

**Pros:** With a password set, every request, including the photo route and the paid OCR route, needed it. That is real protection for the tunnel case.
**Cons:** More code and more documentation than the demo is about, one more thing to configure, and a security feature that is only as good as the single shared secret behind it. It also taught a lesson that made the simplest version unsafe (see below).

### Option C: Real authentication (accounts, sessions or SSO)

Rejected. It would be most of a second application, with user storage, sessions or an identity provider, per-user access to lists and photos, and rate limiting. That is far outside the purpose of the demo. It is also what a real deployment would need, so it belongs to the product this is not.

### Option D: Rely on the network, not the app

Bind the dev server to localhost only (`next dev -H 127.0.0.1`), or put the app behind something that authenticates for it, such as a private network or an identity-aware proxy. This is what a real deployment should do, and the README's "only on localhost or a network you trust" is this option stated as advice. It isn't enforced by the app, so it cannot be a substitute for the warning.

## What building the gate showed

These findings were recorded in ADR-001's change log, and are repeated here because they decide whether a "light" gate is worth having:

- **Headers can't prove a request is local.** Next.js adds `x-forwarded-for: ::1` and `x-forwarded-host` to every request itself, never exposes the connecting address, and passes a client's `Host` and `X-Forwarded-For` through untouched. Over a LAN address with a faked `Host: localhost` and `X-Forwarded-For: ::1`, the server saw only the fake values. A rule such as "local requests skip the password" can therefore be faked, and a first version that treated forwarding headers as "remote" blocked every request, including the developer's own.
- **Only a password on every request is real protection.** Anything lighter is a guard against mistakes, not a boundary. A guard that looks like security in a demo is worse than a clear statement that there is none.

## Trade-off analysis

The demo is meant to be run with sample lists, and the money at stake is a few paid OCR calls on an Elastic deployment the person controls. Neither justifies code that would have to be maintained and explained alongside the code the demo is actually about.

The risk is real only if someone ignores the warning and exposes the app, or runs it with real photos of real children on a network they share. A password would not make either of those safe, because it adds nothing about where the photos are stored, who can read the Elasticsearch index, or how long they are kept. The honest mitigation is to say what the demo is, and that is what this decision does.

## Consequences

- **Easier:** nothing to configure, explain or keep working. The README, setup and tests stay focused on OCR and Elasticsearch.
- **Harder:** nothing in the app stops misuse. Someone who exposes it, or uses real photos of children with it, takes on the risk with no safety net.
- **Accepted risks:** listing and fetching every list and photo, enumerating IDs, uploading arbitrary images (limited to JPEG, PNG and WebP, and 8 MB of image data), and triggering paid OCR calls with no rate limit.
- **Stays in place:** the API key never reaches the browser, the list API never returns the photo bytes (the photo has its own route), the image route serves only an allowlist of image types with `nosniff` and a sandboxing CSP, and `npm run cleanup-es` removes every list and photo.

## Open question: the two press photographs

`example-lists/` ships eight images. Six were generated with help from Claude. Two, `luna-fr` and `rafael-fr`, are photographs of real children's handwritten letters, and carry first names. They were committed in `976edaa` and pushed.

Where they came from is now recorded in the README's "Example lists" section, which credits the two French news articles they were taken from (Le Dauphiné Libéré, 24 December 2020, and La Nouvelle République, 21 December 2022) and invites owners to ask for removal. Crediting a source is not the same as having permission to redistribute a newspaper's photograph of a child's letter, so that part is still open. See action item 5.

The README names both articles for the two images without pinning each image to one link. The text of the Le Dauphiné article matches `rafael-fr`, but the La Nouvelle République article is behind a subscription, so which image came from which article could not be checked for `luna-fr`.

## Revisit this decision if

- the app is deployed anywhere beyond a developer's own machine or a network they trust;
- it is shared with other people, or used in a workshop where attendees upload their own photos;
- it handles real photos of real children whose use has not been agreed;
- it gains features that cost money per use, or that act on a person's behalf.

If that happens, don't restore the password gate and stop. Treat it as the start of real authentication (Option C) or a network-level control (Option D). The gate's history in `4f02b94` and `d02ef95` is useful for the tests and the header findings above.

## Action items

1. [x] Remove the password gate: `proxy.ts`, `lib/access.ts`, `lib/gate.ts`, their tests and the `APP_PASSWORD` setting (commit `d02ef95`).
2. [x] State in the README that there is no authentication, that the app is for localhost or a trusted network only, and that it must not be exposed with a tunnel or deployed as it is.
3. [x] Record the decision, and the finding it closes, in [ADR-001](adr-001-thin-backend-over-elasticsearch.md).
4. [x] Record where the images in `example-lists/` came from: the README's "Example lists" section credits the two press photographs and says the other six were generated with help from Claude.
5. [ ] Confirm that the two press photographs (`luna-fr`, `rafael-fr`) may be redistributed, or replace them with images that are clearly free to share. Also confirm which article each came from.

## Amendment (2026-12-01): the All lists page widens what an anonymous visitor sees

**What changed.** [ADR-004](adr-004-server-side-list-search-and-paging.md) adds a page at `/lists` with no authentication, which shows every child's first name, the upload time, whether it came from camera or upload, the status, and, for a failed list, the stored `error` text. It is also searchable by name, so a person can look up a known child without knowing any ID.

**Does it change the decision?** No, but it makes the first accepted risk easier to use. `GET /api/lists` and the home page's Recent lists already exposed names and IDs. Now there is a page designed for browsing and searching them, linked from every screen. A visitor no longer has to know the API.

**The error text.** Showing the stored `error` is not a new leak of internals. Every value written is a fixed string chosen by the OCR route (`GENERIC_ERROR`, `NO_TEXT_ERROR`, `NO_IMAGE_ERROR`), never an Elasticsearch or endpoint message, which is only logged on the server. The risk is therefore low today. It becomes a real leak if anyone stores `e.message` in `error`. Nothing enforces that, so it is a convention.

**What is still not exposed.** The photo and `ocr_semantic` are never returned (`_source_includes: LIST_FIELDS`). The page shows no transcript, but each name is a link to the list page, which does.

**Consequence.** The "Accepted risks" above now include "searching every child's name from a page". The "Revisit" triggers are unchanged, and the search box is a good reason to treat them seriously: if the app is ever shared, `/lists` is the first page to put behind authentication.

## Amendment (2026-12-03): list IDs are generated by Elasticsearch, not random UUIDs

**What changed.** `createList` no longer supplies an ID. Elasticsearch generates one (20 URL-safe characters, for example `pNmMO6IBvf9MAoUbgEFv`), where the app used to generate a random UUID.

**Does it change the decision?** No. It changes how much an ID is worth as a secret, and the decision already says an ID is not one.

- **The IDs are easier to guess.** Elasticsearch's auto-generated IDs are time-based, so a list created close in time to another has a similar ID. A random UUID could not be guessed from a neighbour. Photos are still served to anyone who has the ID (`GET /api/lists/{id}/image`), so a list link is slightly less private than it was. This matters little here, because `GET /api/lists` and the All lists page already hand out every ID, but nobody should share a list link as if it were private.
- **A retried create can duplicate a list.** A client-supplied UUID made a retried request overwrite the same document. Without one, the Elasticsearch client's retry after a network error or a 502, 503 or 504 can create a second list for one upload. It is rare, and harmless in a demo (one extra list, which cleanup removes).

**Consequence.** Nothing in the app assumes an ID's shape: a list's URL, its API routes and the tests all accept any URL-safe ID. If the app is ever put in front of real users, authentication (the revisit triggers above) matters more than the ID format, and creating with a client-generated ID again would make creates idempotent.

## Change log

| Date | Change | Status after |
|---|---|---|
| 2026-11-30 | ADR written and accepted. Decision: no authentication or password gate, because this is a demo that is not intended for production. | Accepted |
| 2026-11-30 | Provenance of `example-lists/` recorded in the README (six generated with help from Claude, two photographs from French news articles). Permission to redistribute the two photographs is still open (action item 5). | Accepted |
| 2026-12-01 | Amendment: the All lists page ([ADR-004](adr-004-server-side-list-search-and-paging.md)) makes names, timestamps and fixed failure messages browsable and searchable with no authentication. Decision unchanged. | Accepted |
| 2026-12-03 | Amendment: list IDs are now generated by Elasticsearch, not random UUIDs. They are time-based and easier to guess, and a retried create can duplicate a list. Decision unchanged. | Accepted |
