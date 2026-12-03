import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { exifJpeg, solidPng } from './support/fixtures';
import { seedList, uploadList } from './support/flows';
import { alerts, badge, transcript } from './support/ui';

test.beforeEach(async () => {
  await fakeEs.reset();
});

test('E2: upload a scan, watch it read, and see the photo beside the transcript', async ({ page }) => {
  await fakeEs.configure({ ocrDelayMs: 700 });
  await uploadList(page, 'Emma');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Emma's list");
  // Real EventSource: the reading state first, then the transcript.
  await expect(page.getByText(/^(Waiting|Reading)$/)).toBeVisible();
  await expect(transcript(page)).toContainText('A red bicycle');
  await expect(badge(page, 'To review')).toBeVisible(); // read, but not yet confirmed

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
  await expect(alerts(page)).toBeVisible();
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
  await expect(alerts(page)).toContainText('Elasticsearch is down');
  await expect(page.getByRole('button', { name: 'Read the list' })).toBeEnabled();
});

/** Reads the stored photo back through the app and measures it, and samples two pixels, in the browser. */
async function measure(page: import('@playwright/test').Page, id: string) {
  return page.evaluate(async (src) => {
    const bitmap = await createImageBitmap(await (await fetch(src)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const px = (x: number, y: number) => [...ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.slice(0, 3)];
    return {
      w: bitmap.width,
      h: bitmap.height,
      top: px(bitmap.width / 2, bitmap.height * 0.1),
      bottom: px(bitmap.width / 2, bitmap.height * 0.9),
      left: px(bitmap.width * 0.1, bitmap.height / 2),
      right: px(bitmap.width * 0.9, bitmap.height / 2),
    };
  }, `/api/lists/${id}/image`);
}

test('E8: a large photo is resized to at most 2048px and stored as a JPEG', async ({ page }) => {
  const id = await uploadList(page, 'Emma', { name: 'big.png', mimeType: 'image/png', buffer: solidPng(4200, 3000) });
  await expect(transcript(page)).toContainText('A red bicycle');

  expect((await fakeEs.state()).docs[id].image_content_type).toBe('image/jpeg');
  const size = await measure(page, id);
  expect(Math.max(size.w, size.h)).toBe(2048);
  expect(size.w / size.h).toBeCloseTo(4200 / 3000, 1);
});

test('E8: a phone photo with EXIF rotation is stored upright, with its content the right way up', async ({ page }) => {
  await page.goto('/');
  // Landscape pixels, red left and blue right, with EXIF orientation 6: shown portrait, red on top, blue at the bottom.
  const photo = await exifJpeg(page, 600, 300, 6);
  const id = await uploadList(page, 'Emma', { name: 'phone.jpg', mimeType: 'image/jpeg', buffer: photo });

  const m = await measure(page, id);
  expect({ w: m.w, h: m.h }).toEqual({ w: 300, h: 600 });
  expect(m.top[0]).toBeGreaterThan(150); // red
  expect(m.top[2]).toBeLessThan(100);
  expect(m.bottom[2]).toBeGreaterThan(150); // blue
  expect(m.bottom[0]).toBeLessThan(100);
});

test('E8: a small photo is not scaled up', async ({ page }) => {
  const id = await uploadList(page, 'Emma', { name: 's.png', mimeType: 'image/png', buffer: solidPng(300, 200) });
  const size = await measure(page, id);
  expect({ w: size.w, h: size.h }).toEqual({ w: 300, h: 200 });
});

test('F8: the photo of a seeded list is served with hardened headers', async ({ request }) => {
  await seedList('33333333-3333-4333-8333-333333333333');
  const res = await request.get('/api/lists/33333333-3333-4333-8333-333333333333/image');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('image/png');
  expect(res.headers()['x-content-type-options']).toBe('nosniff');
  // The photo route's own policy is still there, next to the headers every response gets.
  expect(res.headers()['content-security-policy']).toContain('sandbox');
  expect((await request.get('/api/lists/nope/image')).status()).toBe(404);
});
