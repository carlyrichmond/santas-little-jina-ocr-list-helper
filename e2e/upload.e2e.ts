import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { solidPng } from './support/fixtures';
import { seedList, transcript, uploadList } from './support/flows';

test.beforeEach(async () => {
  await fakeEs.reset();
});

test('E2: upload a scan, watch it read, and see the photo beside the transcript', async ({ page }) => {
  await fakeEs.configure({ ocrDelayMs: 700 });
  await uploadList(page, 'Emma');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Emma's list");
  // Real EventSource: the reading state first, then the transcript.
  await expect(page.locator('.badge').first()).toHaveText(/Waiting|Reading/);
  await expect(transcript(page)).toContainText('A red bicycle');
  await expect(page.locator('.badge-done')).toHaveText('Done');

  const photo = page.getByAltText("Emma's Christmas list");
  await expect(photo).toBeVisible();
  expect(await photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  const state = await fakeEs.state();
  const stored = Object.values(state.docs)[0];
  expect(stored).toMatchObject({ child_name: 'Emma', status: 'done', source: 'upload' });
  expect(state.inferenceCalls).toBe(1);
});

test('E2: the submit button needs both a name and a photo, and Retake goes back to choosing', async ({ page }) => {
  await page.goto('/');
  const submit = page.getByRole('button', { name: 'Read the list' });
  await page.getByRole('button', { name: /Upload scan/ }).click();
  await page.getByLabel('Scan of the letter').setInputFiles({
    name: 'l.png',
    mimeType: 'image/png',
    buffer: solidPng(120, 80),
  });
  await expect(page.getByAltText('Preview of the captured list')).toBeVisible();
  await expect(submit).toBeDisabled(); // photo but no name

  await page.getByLabel("Child's first name").fill('Emma');
  await expect(submit).toBeEnabled();

  await page.getByRole('button', { name: 'Retake' }).click();
  await expect(page.getByAltText('Preview of the captured list')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Upload scan/ })).toBeVisible();
  await expect(submit).toBeDisabled(); // name but no photo
});

test('E2: a file the browser cannot decode shows a message and nothing is saved', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel("Child's first name").fill('Emma');
  await page.getByRole('button', { name: /Upload scan/ }).click();
  await page.getByLabel('Scan of the letter').setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.from('this is not an image'),
  });
  await expect(page.locator('.callout')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read the list' })).toBeDisabled();
  expect(Object.keys((await fakeEs.state()).docs)).toHaveLength(0);
});

test('E2: a server error on save is shown and the button can be used again', async ({ page }) => {
  await page.goto('/');
  await page.route('**/api/lists', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Elasticsearch is down' }),
        })
      : route.continue(),
  );
  await page.getByLabel("Child's first name").fill('Emma');
  await page.getByRole('button', { name: /Upload scan/ }).click();
  await page
    .getByLabel('Scan of the letter')
    .setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: solidPng(100, 60) });
  await page.getByRole('button', { name: 'Read the list' }).click();
  await expect(page.locator('.callout')).toContainText('Elasticsearch is down');
  await expect(page.getByRole('button', { name: 'Read the list' })).toBeEnabled();
});

test('E8: a large photo is resized to at most 2048px and sent as a JPEG', async ({ page }) => {
  await uploadList(page, 'Emma', { name: 'big.png', mimeType: 'image/png', buffer: solidPng(4200, 3000) });
  await expect(transcript(page)).toContainText('A red bicycle');

  const { docs } = await fakeEs.state();
  const stored = Object.values(docs)[0] as { image_content_type: string; image_data_length?: number };
  expect(stored).toBeDefined();
  const sent = (await fakeEs.state()).requests.find((r) => r.method === 'PUT' && r.path.includes('/_doc/'));
  const body = sent?.body as { image_content_type: string; image_data_length: number };
  expect(body.image_content_type).toBe('image/jpeg');

  // Read the real stored image back through the app and measure it in the browser.
  const id = new URL(page.url()).pathname.split('/').pop();
  const size = await page.evaluate(async (src) => {
    const bitmap = await createImageBitmap(await (await fetch(src)).blob());
    return { w: bitmap.width, h: bitmap.height };
  }, `/api/lists/${id}/image`);
  expect(Math.max(size.w, size.h)).toBe(2048);
  expect(size.w / size.h).toBeCloseTo(4200 / 3000, 1);
});

test('E8: a small photo is not scaled up', async ({ page }) => {
  const id = await uploadList(page, 'Emma', { name: 's.png', mimeType: 'image/png', buffer: solidPng(300, 200) });
  const size = await page.evaluate(async (src) => {
    const bitmap = await createImageBitmap(await (await fetch(src)).blob());
    return { w: bitmap.width, h: bitmap.height };
  }, `/api/lists/${id}/image`);
  expect(size).toEqual({ w: 300, h: 200 });
});

test('F8: the photo of a seeded list is served with hardened headers', async ({ request }) => {
  await seedList('33333333-3333-4333-8333-333333333333');
  const res = await request.get('/api/lists/33333333-3333-4333-8333-333333333333/image');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('image/png');
  expect(res.headers()['x-content-type-options']).toBe('nosniff');
  expect((await request.get('/api/lists/nope/image')).status()).toBe(404);
});
