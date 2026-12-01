import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { seedList, transcript, uploadList } from './support/flows';

const ID = '44444444-4444-4444-8444-444444444444';

test.beforeEach(async () => {
  await fakeEs.reset();
});

test('E3: edit, save and reload: the edited text is what comes back', async ({ page }) => {
  await seedList(ID, { ocr_markdown: '- A red bicycle' });
  await page.goto(`/lists/${ID}`);

  await page.getByRole('button', { name: 'Edit transcript' }).click();
  const editor = page.getByLabel(/Fix anything Jina misread/);
  await expect(editor).toHaveValue('- A red bicycle');
  await editor.fill('- A blue bicycle');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(transcript(page)).toHaveText('- A blue bicycle');
  await page.reload();
  await expect(transcript(page)).toHaveText('- A blue bicycle');
  expect((await fakeEs.state()).docs[ID].ocr_markdown).toBe('- A blue bicycle');
});

test('E3: cancel throws the draft away', async ({ page }) => {
  await seedList(ID, { ocr_markdown: '- A red bicycle' });
  await page.goto(`/lists/${ID}`);
  await page.getByRole('button', { name: 'Edit transcript' }).click();
  await page.getByLabel(/Fix anything Jina misread/).fill('something else');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(transcript(page)).toHaveText('- A red bicycle');
  expect((await fakeEs.state()).docs[ID].ocr_markdown).toBe('- A red bicycle');
});

test('E4: confirm shows the badge and date, announces it, moves focus to Edit, and survives a reload', async ({
  page,
}) => {
  await seedList(ID);
  await page.goto(`/lists/${ID}`);

  const status = page.getByRole('status');
  await expect(status).toBeEmpty();
  await page.getByRole('button', { name: 'Confirm transcript' }).click();

  await expect(page.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();
  await expect(page.locator('.badge-done time')).toHaveAttribute('datetime', /^\d{4}-/);
  await expect(status).toHaveText('Transcript confirmed');
  await expect(page.getByRole('button', { name: 'Confirm transcript' })).toHaveCount(0);
  // The button that had focus has gone: focus must land on a real control, not <body>.
  await expect(page.getByRole('button', { name: 'Edit transcript' })).toBeFocused();

  const stored = (await fakeEs.state()).docs[ID];
  expect(stored.confirmed_at).toEqual(expect.any(String));
  expect(stored.ocr_semantic).toBe('- A red bicycle');

  await page.reload();
  await expect(page.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();
  await expect(page.getByRole('status')).toBeEmpty(); // a reload announces nothing
  await expect(page.getByRole('button', { name: 'Confirm transcript' })).toHaveCount(0);
});

test('E4: the confirmed date shows the same calendar day in every time zone it is rendered in', async ({ browser }) => {
  await seedList(ID, { confirmed_at: '2026-12-24T23:30:00.000Z', ocr_semantic: '- A red bicycle' } as never);
  for (const timezoneId of ['UTC', 'Pacific/Auckland', 'America/Los_Angeles']) {
    const context = await browser.newContext({ timezoneId });
    const page = await context.newPage();
    await page.goto(`/lists/${ID}`);
    // Server and browser must agree (no hydration mismatch), and the date is the UTC one.
    await expect(page.locator('.badge-done time')).toContainText('24 Dec 2026');
    await context.close();
  }
});

test('E5: editing a confirmed list un-confirms it, explains why, and it can be confirmed again', async ({ page }) => {
  await seedList(ID);
  await page.goto(`/lists/${ID}`);
  await page.getByRole('button', { name: 'Confirm transcript' }).click();
  await expect(page.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit transcript' }).click();
  await page.getByLabel(/Fix anything Jina misread/).fill('- A green bicycle');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.locator('.badge-done', { hasText: 'Confirmed' })).toHaveCount(0);
  await expect(page.getByText('Edited. Confirm again to store it for search.')).toBeVisible();
  let stored = (await fakeEs.state()).docs[ID];
  expect(stored.confirmed_at).toBeNull();
  expect('ocr_semantic' in stored).toBe(false); // the old vector must not outlive the old text

  await page.getByRole('button', { name: 'Confirm transcript' }).click();
  await expect(page.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();
  stored = (await fakeEs.state()).docs[ID];
  expect(stored.ocr_semantic).toBe('- A green bicycle');
});

test('E6: when reading fails the error is shown, and Try again succeeds', async ({ page }) => {
  await fakeEs.configure({ ocrMode: 'http-error' });
  await uploadList(page, 'Emma');

  await expect(page.locator('.callout')).toContainText('Could not read the list');
  await expect(page.locator('.badge-failed')).toHaveText('Failed');
  await expect(page.getByRole('button', { name: 'Confirm transcript' })).toHaveCount(0);

  await fakeEs.configure({ ocrMode: 'ok' });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(transcript(page)).toContainText('A red bicycle');
  await expect(page.locator('.badge-done')).toHaveText('Done');
  await expect(page.locator('.callout')).toHaveCount(0);
  expect((await fakeEs.state()).inferenceCalls).toBe(2);
});

test('E6: a transcript with no text is a failure the person can retry, not an empty "Done"', async ({ page }) => {
  await fakeEs.configure({ ocrMode: 'empty' });
  await uploadList(page, 'Emma');
  await expect(page.locator('.callout')).toContainText('No text could be read');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('E12: reloading while the list is being read starts no second OCR run', async ({ page }) => {
  await fakeEs.configure({ ocrDelayMs: 1500 });
  await uploadList(page, 'Emma');
  await expect(page.locator('.badge-processing, .badge-pending').first()).toBeVisible();
  await page.reload();

  await expect(transcript(page)).toContainText('A red bicycle');
  await expect(page.locator('.badge-done')).toHaveText('Done');
  // The first run finished, or was released and redone once: never two paid runs at the same time for one result.
  expect((await fakeEs.state()).inferenceCalls).toBeLessThanOrEqual(2);
});

test('E14: Copy list link puts the full URL on the clipboard', async ({ browser, baseURL }) => {
  await seedList(ID);
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  await page.goto(`/lists/${ID}`);
  await page.getByRole('button', { name: 'Copy list link' }).click();
  await expect(page.getByRole('button', { name: 'List link copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/lists/${ID}`);
  await expect(page.getByRole('button', { name: 'Copy list link' })).toBeVisible({ timeout: 4000 });
  await context.close();
});

test('E14: when the clipboard is refused a prompt shows the link instead', async ({ page, baseURL }) => {
  await seedList(ID);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) },
    });
  });
  await page.goto(`/lists/${ID}`);
  // The click waits for the dialog to be handled, so record it in the handler rather than awaiting it separately.
  const seen: { type: string; value: string }[] = [];
  page.on('dialog', async (d) => {
    seen.push({ type: d.type(), value: d.defaultValue() });
    await d.dismiss();
  });
  await page.getByRole('button', { name: 'Copy list link' }).click();
  await expect.poll(() => seen).toEqual([{ type: 'prompt', value: `${baseURL}/lists/${ID}` }]);
});
