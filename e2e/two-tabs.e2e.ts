import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { seedList } from './support/flows';

const ID = '55555555-5555-4555-8555-555555555555';

test.beforeEach(async () => {
  await fakeEs.reset();
});

test('E11: a tab with stale text cannot confirm it after another tab edited and confirmed', async ({ browser }) => {
  await seedList(ID, { ocr_markdown: '- A red bicycle' });
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await a.goto(`/lists/${ID}`);
  await b.goto(`/lists/${ID}`);

  // Tab A edits and confirms the new text.
  await a.getByRole('button', { name: 'Edit transcript' }).click();
  await a.getByLabel(/Fix anything Jina misread/).fill('- A blue bicycle');
  await a.getByRole('button', { name: 'Save' }).click();
  await a.getByRole('button', { name: 'Confirm transcript' }).click();
  await expect(a.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();

  // Tab B still shows the old text. Confirming it must be refused and must not change what is stored.
  await b.getByRole('button', { name: 'Confirm transcript' }).click();
  await expect(b.locator('.callout')).toContainText(/reload/i);
  await expect(b.locator('.badge-done', { hasText: 'Confirmed' })).toHaveCount(0);

  const stored = (await fakeEs.state()).docs[ID];
  expect(stored.ocr_markdown).toBe('- A blue bicycle');
  expect(stored.ocr_semantic).toBe('- A blue bicycle');

  // After a reload B sees the new, confirmed text.
  await b.reload();
  await expect(b.locator('.transcript')).toHaveText('- A blue bicycle');
  await expect(b.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();
});

test('E11: two tabs confirming the same text at once both end up confirmed, once', async ({ browser }) => {
  await seedList(ID);
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await a.goto(`/lists/${ID}`);
  await b.goto(`/lists/${ID}`);

  await Promise.all([
    a.getByRole('button', { name: 'Confirm transcript' }).click(),
    b.getByRole('button', { name: 'Confirm transcript' }).click(),
  ]);
  await expect(a.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();
  await expect(b.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();
  expect((await fakeEs.state()).docs[ID].ocr_semantic).toBe('- A red bicycle');
});
