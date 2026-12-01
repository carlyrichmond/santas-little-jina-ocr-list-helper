import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { seedList } from './support/flows';
import { alerts, badge, button, transcript } from './support/ui';

const ID = '55555555-5555-4555-8555-555555555555';
const EDITOR = /Fix anything Jina misread/;

test.beforeEach(async () => {
  await fakeEs.reset();
});

test('E11: a tab with stale text cannot confirm it, is told to reload, and sees the new text after reloading', async ({
  browser,
}) => {
  await seedList(ID, { ocr_markdown: '- A red bicycle' });
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await a.goto(`/lists/${ID}`);
  await b.goto(`/lists/${ID}`);

  // Tab A edits and confirms the new text.
  await button(a, 'Edit transcript').click();
  await a.getByLabel(EDITOR).fill('- A blue bicycle');
  await button(a, 'Save and confirm').click();
  await expect(badge(a, 'Confirmed')).toBeVisible();

  // Tab B still shows the old text. Confirming it must be refused and must not change what is stored.
  await button(b, 'Confirm transcript').click();
  await expect(alerts(b)).toContainText('This transcript changed somewhere else');
  await expect(badge(b, 'Confirmed')).toHaveCount(0);
  await expect(button(b, 'Confirm transcript')).toHaveCount(0); // the only thing offered is a reload
  await expect(button(b, 'Edit transcript')).toHaveCount(0);
  await expect(button(b, 'Reload transcript')).toBeFocused(); // focus is not lost to <body> when Confirm goes away

  const stored = (await fakeEs.state()).docs[ID];
  expect(stored.ocr_markdown).toBe('- A blue bicycle');
  expect(stored.ocr_semantic).toBe('- A blue bicycle');

  await button(b, 'Reload transcript').click();
  await expect(transcript(b)).toHaveText('- A blue bicycle');
  await expect(badge(b, 'Confirmed')).toBeVisible();
});

test('E11: two tabs confirming the same text at the same moment both end up confirmed, with one winning the write', async ({
  browser,
}) => {
  await seedList(ID);
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await a.goto(`/lists/${ID}`);
  await b.goto(`/lists/${ID}`);

  // Hold each update back so both confirms read the list before either writes: the second write is a real 409.
  await fakeEs.configure({ updateDelayMs: 400 });
  await Promise.all([button(a, 'Confirm transcript').click(), button(b, 'Confirm transcript').click()]);
  await expect(badge(a, 'Confirmed')).toBeVisible();
  await expect(badge(b, 'Confirmed')).toBeVisible();

  const state = await fakeEs.state();
  expect(state.conflicts).toBeGreaterThanOrEqual(1); // the race really happened
  expect(state.docs[ID].ocr_semantic).toBe('- A red bicycle');
  await expect(alerts(a)).toHaveCount(0);
  await expect(alerts(b)).toHaveCount(0);
});
