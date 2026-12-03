import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { seedList } from './support/flows';

test.beforeEach(async () => {
  await fakeEs.reset();
});

test('E1: the home page renders the masthead, the form and the empty state without console errors', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));

  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Read every letter to Santa');
  await expect(page.getByRole('heading', { name: 'New list' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read the list' })).toBeDisabled();
  await expect(page.getByText('Add a name and a photo to continue.')).toBeVisible();
  await expect(page.getByText('No lists yet.')).toBeVisible();
  expect(problems).toEqual([]);
});

test('E13: recent lists show each list with its name, its status (only a confirmed list is "Confirmed") and a link', async ({
  page,
}) => {
  await seedList('11111111-1111-4111-8111-111111111111', { child_name: 'Ada', status: 'done' });
  await seedList('22222222-2222-4222-8222-222222222222', { child_name: 'Ben', status: 'failed' });
  await seedList('33333333-3333-4333-8333-333333333333', {
    child_name: 'Cal',
    status: 'done',
    confirmed_at: '2026-12-01T10:00:00.000Z',
  });
  await seedList('44444444-4444-4444-8444-444444444444', { child_name: 'Dee', status: 'pending', ocr_markdown: '' });
  await page.goto('/');

  const ada = page.getByRole('link', { name: /Ada/ });
  await expect(ada).toContainText('To review');
  await expect(ada.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d\d-\d\dT/);
  await expect(page.getByRole('link', { name: /Ben/ })).toContainText('Failed');
  await expect(page.getByRole('link', { name: /Cal/ })).toContainText('Confirmed');
  await expect(page.getByRole('link', { name: /Dee/ })).toContainText('Waiting');

  await ada.click();
  await expect(page).toHaveURL(/\/lists\/11111111-1111-4111-8111-111111111111$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Ada's list");
});

test('E13: confirming a list changes its badge on the home page from "To review" to "Confirmed"', async ({ page }) => {
  const id = '11111111-1111-4111-8111-111111111111';
  await seedList(id, { child_name: 'Ada' });
  await page.goto(`/lists/${id}`);
  await page.getByRole('button', { name: 'Confirm transcript' }).click();
  await expect(page.getByText('Transcript confirmed', { exact: true })).toBeAttached();

  await page.goto('/');
  await expect(page.getByRole('link', { name: /Ada/ })).toContainText('Confirmed');
});

test('E13: when Elasticsearch has no lists index the page shows a hint instead of crashing', async ({ page }) => {
  await fakeEs.configure({ searchMissing: true });
  await page.goto('/');
  await expect(page.getByText('Recent lists will appear here once Elasticsearch is set up.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read the list' })).toBeVisible();
});

test('E7: an unknown list id gives a 404 page', async ({ page }) => {
  const res = await page.goto('/lists/does-not-exist');
  expect(res?.status()).toBe(404);
  await expect(page.getByText(/could not be found|404/i).first()).toBeVisible();
});

test('E17: the manifest and icons load, and nothing is requested from another origin (fonts are bundled)', async ({
  page,
  request,
}) => {
  const foreign: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol.startsWith('http')) foreign.push(r.url());
  });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);

  const manifest = await request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  const json = await manifest.json();
  expect(json).toMatchObject({ short_name: "Santa's Lists", display: 'standalone', start_url: '/' });
  for (const icon of json.icons as { src: string }[]) {
    expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
  }

  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#101C3F');
  const families = await page.evaluate(() => [...document.fonts].map((f) => `${f.family}:${f.status}`));
  expect(families.some((f) => f.includes('loaded'))).toBe(true);
  expect(foreign).toEqual([]);
});

test('F9: every page and API response carries the security headers, and the camera is still allowed', async ({
  request,
}) => {
  await seedList('44444444-4444-4444-8444-444444444444');
  const paths = [
    '/',
    '/lists',
    '/lists/44444444-4444-4444-8444-444444444444',
    '/lists/does-not-exist',
    '/api/lists',
    '/api/lists/44444444-4444-4444-8444-444444444444',
    '/manifest.webmanifest',
  ];
  for (const path of paths) {
    const headers = (await request.get(path)).headers();
    expect(headers['x-frame-options'], path).toBe('DENY');
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    // Camera for this origin only (the app takes photos), and the features it never uses are off.
    expect(headers['permissions-policy'], path).toContain('camera=(self)');
    expect(headers['permissions-policy'], path).toContain('geolocation=()');
    expect(headers['permissions-policy'], path).toContain('microphone=()');
  }
});
