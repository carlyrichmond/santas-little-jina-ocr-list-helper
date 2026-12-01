# ADR-005: Run the CI browser tests in the Playwright container image, not with apt installs on the runner

[Back to the architecture overview](ARCHITECTURE.md)

**Status:** Proposed
**Date:** 2026-12-01
**Deciders:** Carly Richmond

## Context

The `e2e` job in `.github/workflows/ci.yml` drives the built app in Chromium and WebKit. It used to run `npx playwright install --with-deps chromium webkit` on a bare `ubuntu-latest` runner. That command downloads the browsers and then runs `apt-get install` for the system libraries they need. WebKit alone pulls in fonts, GStreamer and many more.

On 2026-12-01 the job failed before any test ran. apt fetched 130 MB in 9 min 19 s (about 232 kB/s), then `security.ubuntu.com` dropped the connection (`Could not wait for server fd - select (11: Resource temporarily unavailable)`) and the step ended with `Failed to install browsers`. Nothing in the code or the tests was wrong. A slow Ubuntu mirror, with no retry, failed the job.

Forces at play:

- **The failure is in the network, not the code.** Whatever we choose has to take the Ubuntu mirrors out of the critical path, or tolerate them failing.
- **Caching only covers half of it.** The browser binaries live in `~/.cache/ms-playwright` and can be cached. The apt packages cannot be cached the same way, so a cache hit still leaves an apt step on every run.
- **Playwright ties its browsers to its own version.** `@playwright/test` is pinned to 1.65.1 in `package-lock.json`, and each version expects specific browser builds.
- **This is a demo repo with one maintainer.** The fix should be small and have no moving parts that need regular attention.
- **The job has a 15 minute timeout.** The failed run spent over 9 minutes on apt alone.

## Decision

**Run the `e2e` job in the `mcr.microsoft.com/playwright:v1.65.1-noble` container image and remove the browser install step.** The image ships the browsers and every system library, pulled from Microsoft's registry, so the job makes no apt call at all.

The image tag must match the `@playwright/test` version. A Dependabot entry for the `docker` ecosystem on `.github/workflows` is not enough on its own, because the tag and the npm package have to move together, so the workflow gets a comment and a check (see Action Items).

The cache-and-retry change applied earlier the same day (browser cache, `apt-get update`, a three attempt retry loop) is replaced by this decision, and is kept as the fallback if the container turns out to be a problem.

## Options Considered

### Option A: Cache the browsers, and `apt-get update` plus retry the system libraries

Cache `~/.cache/ms-playwright` with `actions/cache`, and wrap `playwright install --with-deps` (or `install-deps` on a cache hit) in `apt-get update` and a three attempt retry loop.

| Dimension | Assessment |
|-----------|------------|
| Complexity | Medium: two install steps, a cache key, a retry loop, all in the workflow |
| Cost | Free. Saves the browser download on a cache hit, but still downloads the apt packages every run |
| Scalability | Fine for one job. Every job that needs browsers repeats the same block |
| Team familiarity | High: plain `actions/cache` and shell |

**Pros:**

- No new concept: the job still runs on the runner directly.
- No version tag to keep in step: `npx playwright install` always installs what the lockfile expects.
- Retries absorb a one-off dropped connection.

**Cons:**

- apt is still on the critical path of every run. The cache does not remove the thing that failed, and a retry only helps if the mirror recovers within about 45 seconds.
- The retry loop can hide a real, persistent problem behind three slow attempts, and a run that is slow because of apt can still hit the 15 minute timeout.
- More YAML and two code paths (cache hit and miss) to keep working.
- The cache key is the lockfile hash, so any dependency change throws the cache away, not only a Playwright bump.

### Option B: Run the job in the Playwright container image (chosen)

```yaml
e2e:
  runs-on: ubuntu-latest
  container:
    image: mcr.microsoft.com/playwright:v1.65.1-noble
```

| Dimension | Assessment |
|-----------|------------|
| Complexity | Low in the workflow (one `container:` key, one step removed). One new thing to keep in step: the image tag |
| Cost | Free. The image is about 2 GB, pulled from `mcr.microsoft.com` on each run, and typically faster and steadier than apt over the same runner network |
| Scalability | Good. Any further browser job reuses the same image line |
| Team familiarity | Medium: needs a basic understanding of job containers, but nothing else changes |

**Pros:**

- Removes apt, and the Ubuntu mirrors, from the job entirely. This is the failure that was reported.
- The OS libraries and browser builds match the Playwright version by construction, so a mismatch fails fast instead of producing odd rendering differences.
- Fewer steps and no retry loop to maintain.
- Microsoft publishes and tests this image for exactly this use, and the `v1.65.1-noble` tag is confirmed to exist.

**Cons:**

- The image tag and `@playwright/test` must be bumped together. If they drift, Playwright reports that the browser executable is missing, which is a clear failure but still a manual fix.
- A roughly 2 GB pull on every run adds time (typically under a minute on GitHub-hosted runners), and `mcr.microsoft.com` can fail like any registry, though it has been steadier than the Ubuntu mirrors.
- Runs as root inside the container, and the app's Next.js `webServer` and tests run in the same container. This should work, but it differs from the local setup and is not verified until the first CI run.
- The image bundles its own Node. The workflow still calls `actions/setup-node` to pin Node 24 to match `.nvmrc`, so this needs checking against the image's default.

### Option C: Do nothing and re-run on failure

| Dimension | Assessment |
|-----------|------------|
| Complexity | None |
| Cost | A manual re-run, and a red check until someone notices |
| Scalability | Poor: every transient mirror failure needs a person |
| Team familiarity | High |

**Pros:** No change.
**Cons:** The failure will come back, and a red `e2e` check on a pull request trains people to ignore it. Not recommended.

## Trade-off Analysis

The deciding point is that **Option A treats the symptom and leaves the cause**. The reported failure was apt failing to download 130 MB from `security.ubuntu.com`. A browser cache does not change that: on a cache hit the job still runs `apt-get update` and `install-deps`, and on a miss it does the full install. The retry loop helps with a dropped connection but does nothing about a slow mirror, and a slow mirror is what made the failed run take over 9 minutes before it failed.

**Option B removes the cause.** There is no apt step, so there is nothing for an Ubuntu mirror to fail. The price is one coupling, the image tag against the npm version, which is a visible and cheap thing to maintain compared with a retry loop and a two-branch cache.

Option A's real advantage is that it needs no new concept, and its tag never drifts. For a single-maintainer demo repo that matters, but the drift is easy to guard against with a one-line check in CI (below), and the failure mode when it does drift is loud, not silent.

**Recommendation: Option B.** Your instinct is right. The container removes the dependency that failed, where the cache and retry only make that dependency less likely to hurt.

One thing is not yet proven: the job has never run in the container. The first CI run is the real test, and the Consequences section says what to check.

## Consequences

**What becomes easier:**

- The `e2e` job has one fewer step and no apt, so it is shorter and has fewer ways to fail.
- Browser and OS library versions are the same on every run.
- Adding another browser job later is one `container:` line.

**What becomes harder:**

- Bumping `@playwright/test` is now a two place change (`package.json` and the image tag in `ci.yml`).
- Reproducing a CI failure locally means running the same image (`docker run --rm -it --ipc=host mcr.microsoft.com/playwright:v1.65.1-noble`), not just running the tests on the laptop.

**What to revisit:**

- After the first run, check the job time against the 15 minute timeout, and that `actions/setup-node` still gives Node 24 inside the container.
- If `mcr.microsoft.com` pulls prove flaky, fall back to Option A, which is still in git history (the commit that added the cache and retry).
- If the project gains more browser jobs, consider a reusable workflow so the image line lives in one place.

## Action Items

1. [ ] Replace the cache, `Install browsers` and `Install system dependencies` steps in the `e2e` job with `container: image: mcr.microsoft.com/playwright:v1.65.1-noble`.
2. [ ] Add a step that fails with a clear message when the image tag does not match the installed `@playwright/test` version, for example by comparing `npx playwright --version` to the tag.
3. [ ] Check the Node version inside the container against `.nvmrc`, and keep `actions/setup-node` if it differs.
4. [ ] Push, confirm all 57 browser tests pass in CI, and record the job time.
5. [ ] Add a short note to `TESTING.md` that the Playwright version and the image tag are bumped together.
6. [ ] Mark this ADR Accepted once step 4 passes, and add it to the table in `ARCHITECTURE.md`.
