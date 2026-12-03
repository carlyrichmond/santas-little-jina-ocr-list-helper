import { expect, test, type Page } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { smallLetter } from './support/fixtures';
import { listId, seedList, seedMany, uploadList } from './support/flows';

test.beforeEach(async () => {
  await fakeEs.reset();
});

const rows = (page: Page) => page.locator('table tbody tr');
const names = (page: Page) => page.locator('table tbody td.child a').allTextContents();
const filters = (page: Page) => page.getByRole('navigation', { name: 'Filter by status' });
const filter = (page: Page, label: string) => filters(page).getByRole('link', { name: new RegExp(`^${label} \\d+$`) });
const search = (page: Page) => page.getByRole('searchbox', { name: "Search by child's name" });
const footer = (page: Page) => page.locator('.table-foot');

/** A mixed set: one of each state, with dates and sources chosen so every column can be checked. */
async function seedMixed() {
  await seedList(listId(1), {
    child_name: 'Ada',
    source: 'camera',
    status: 'done',
    created_at: '2026-11-30T09:14:00.000Z',
  });
  await seedList(listId(2), {
    child_name: 'Ben',
    status: 'failed',
    error: 'The photo was too blurry to read.',
    ocr_markdown: '',
    created_at: '2026-11-29T18:05:00.000Z',
  });
  await seedList(listId(3), {
    child_name: 'Cal',
    status: 'done',
    confirmed_at: '2026-11-30T10:00:00.000Z',
    created_at: '2026-11-28T10:00:00.000Z',
  });
  await seedList(listId(4), {
    child_name: 'Dee',
    status: 'pending',
    ocr_markdown: '',
    created_at: '2026-11-27T10:00:00.000Z',
  });
  await seedList(listId(5), {
    child_name: 'Eli',
    status: 'processing',
    ocr_markdown: '',
    created_at: '2026-11-26T10:00:00.000Z',
  });
}

test('A1: the main navigation links New list and All lists, and marks the current page on each page', async ({
  page,
}) => {
  await seedList(listId(1), { child_name: 'Ada' });
  const nav = page.getByRole('navigation', { name: 'Main' });

  await page.goto('/');
  await expect(nav.getByRole('link')).toHaveText(['New list', 'All lists']);
  await expect(nav.locator('a[aria-current="page"]')).toHaveText('New list');
  await expect(page.getByText(/powered by jina-ocr-v1/)).toHaveCount(0);

  await nav.getByRole('link', { name: 'All lists' }).click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('All lists');
  await expect(nav.locator('a[aria-current="page"]')).toHaveText('All lists');
  await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);

  await page.goto(`/lists/${listId(1)}`);
  await expect(nav.locator('a[aria-current="page"]')).toHaveText('All lists');

  await nav.getByRole('link', { name: 'New list' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(nav.locator('a[aria-current="page"]')).toHaveText('New list');
});

test('A2: the home page ends Recent lists with a View all lists link that opens the All lists page', async ({
  page,
}) => {
  await seedList(listId(1), { child_name: 'Ada' });
  await page.goto('/');
  await page.getByRole('link', { name: 'View all lists' }).click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByRole('link', { name: 'Ada' })).toBeVisible();
});

test('A3: the table shows each list with its name, UTC date, source and status, newest first, and the heading counts', async ({
  page,
}) => {
  await seedMixed();
  await page.goto('/lists');

  await expect(page.getByText('5 lists, 1 to review')).toBeVisible();
  await expect(page.getByRole('columnheader')).toHaveText(['Child', 'Uploaded', 'From', 'Status']);
  expect(await names(page)).toEqual(['Ada', 'Ben', 'Cal', 'Dee', 'Eli']);

  const ada = rows(page).nth(0);
  await expect(ada.locator('time')).toHaveText('30 Nov 2026, 09:14');
  await expect(ada.locator('time')).toHaveAttribute('datetime', '2026-11-30T09:14:00.000Z');
  await expect(ada).toContainText('Camera');
  await expect(ada).toContainText('To review');
  await expect(rows(page).nth(1)).toContainText('Upload');
  await expect(rows(page).nth(1)).toContainText('Failed');
  await expect(rows(page).nth(2)).toContainText('Confirmed');
  await expect(rows(page).nth(3)).toContainText('Waiting');
  await expect(rows(page).nth(4)).toContainText('Reading');
  await expect(footer(page)).toContainText('Showing all 5 lists');
});

test('A4: the singular is used for one list, and the page has no console errors or hydration warnings', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));
  await seedList(listId(1), { child_name: 'Ada' });
  await page.goto('/lists');
  await expect(page.getByText('1 list, 1 to review')).toBeVisible();
  await expect(footer(page)).toContainText('Showing all 1 list');
  expect(problems).toEqual([]);
});

test('A5: a row opens its list, from the name and from anywhere else in the row', async ({ page }) => {
  await seedMixed();
  await page.goto('/lists');
  await page.getByRole('link', { name: 'Ada' }).click();
  await expect(page).toHaveURL(new RegExp(`/lists/${listId(1)}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("Ada's list");

  await page.goto('/lists');
  // The name link covers the whole row, so Playwright sees it intercept the click: force it, the browser still
  // delivers the click to whatever is on top at that point, which is what a person's tap does.
  await rows(page).nth(2).getByText('Upload').click({ force: true });
  await expect(page).toHaveURL(new RegExp(`/lists/${listId(3)}$`));
});

test('A6: failed lists say why under the Failed badge, and a long reason is cut with an ellipsis', async ({ page }) => {
  await seedMixed();
  await seedList(listId(6), {
    child_name: 'Fay',
    status: 'failed',
    error: 'z'.repeat(200),
    created_at: '2026-11-25T10:00:00.000Z',
  });
  await page.goto('/lists');
  await expect(rows(page).nth(1).locator('.reason')).toHaveText('The photo was too blurry to read.');
  await expect(rows(page).nth(5).locator('.reason')).toHaveText(`${'z'.repeat(160)}…`);
  await expect(rows(page).nth(0).locator('.reason')).toHaveCount(0);
});

test('A7: a failed OCR run shows its reason on the All lists page', async ({ page }) => {
  await fakeEs.configure({ ocrMode: 'http-error' });
  await page.goto('/');
  await page.getByLabel("Child's first name").fill('Gus');
  await page.getByRole('button', { name: /Upload scan/ }).click();
  await page.getByLabel('Scan of the letter').setInputFiles(smallLetter());
  await page.getByRole('button', { name: 'Read the list' }).click();
  await page.waitForURL(/\/lists\/[A-Za-z0-9_-]+$/);
  await expect(page.getByText('Failed', { exact: true }).first()).toBeVisible({ timeout: 15_000 });

  await page.goto('/lists');
  const row = rows(page).filter({ hasText: 'Gus' });
  await expect(row).toContainText('Failed');
  await expect(row.locator('.reason')).toBeVisible();
});

test('A8: every filter shows its count, in order, including zeros, and the current one is marked', async ({ page }) => {
  await seedMixed();
  await page.goto('/lists');

  await expect(filters(page).getByRole('link')).toHaveText([
    'All 5',
    'To review 1',
    'Confirmed 1',
    'Failed 1',
    'Reading 1',
    'Waiting 1',
  ]);
  await expect(filters(page).locator('a[aria-current="true"]')).toHaveText('All 5');
});

test('A9: choosing a filter shows only those lists, keeps every count, and marks it current', async ({ page }) => {
  await seedMixed();
  await seedList(listId(6), { child_name: 'Fay', status: 'done', created_at: '2026-11-24T10:00:00.000Z' });
  await page.goto('/lists');

  const expected: [string, string[]][] = [
    ['To review', ['Ada', 'Fay']],
    ['Confirmed', ['Cal']],
    ['Failed', ['Ben']],
    ['Reading', ['Eli']],
    ['Waiting', ['Dee']],
    ['All', ['Ada', 'Ben', 'Cal', 'Dee', 'Eli', 'Fay']],
  ];
  for (const [label, who] of expected) {
    await filter(page, label).click();
    await expect(filters(page).locator('a[aria-current="true"]')).toContainText(label);
    await expect(footer(page)).toContainText(`Showing all ${who.length} ${who.length === 1 ? 'list' : 'lists'}`);
    expect(await names(page), label).toEqual(who);
    await expect(filters(page).getByRole('link')).toHaveText([
      'All 6',
      'To review 2',
      'Confirmed 1',
      'Failed 1',
      'Reading 1',
      'Waiting 1',
    ]);
  }
  await filter(page, 'Failed').click();
  await expect(page).toHaveURL(/\/lists\?status=failed$/);
});

test('A10: only a done list without confirmed_at is To review, even one with confirmed_at null after an edit', async ({
  page,
}) => {
  await seedList(listId(1), { child_name: 'Ada', confirmed_at: null });
  await seedList(listId(2), { child_name: 'Ben', confirmed_at: '2026-11-30T10:00:00.000Z' });
  await page.goto('/lists?status=review');
  expect(await names(page)).toEqual(['Ada']);
  await page.goto('/lists?status=confirmed');
  expect(await names(page)).toEqual(['Ben']);
});

test('A11: confirming a list moves it from To review to Confirmed on the All lists page', async ({ page }) => {
  await seedList(listId(1), { child_name: 'Ada' });
  await page.goto(`/lists/${listId(1)}`);
  await page.getByRole('button', { name: 'Confirm transcript' }).click();
  await expect(page.getByText('Transcript confirmed', { exact: true })).toBeAttached();
  await page.goto('/lists');
  await expect(filters(page).getByRole('link')).toContainText(['All 1', 'To review 0', 'Confirmed 1']);
  await expect(page.getByText('1 list, 0 to review')).toBeVisible();
});

test('A12: a search finds names containing the text, in any case, and the counts follow the search', async ({
  page,
}) => {
  await seedMixed();
  await seedList(listId(6), { child_name: 'Emma', status: 'failed', created_at: '2026-11-25T10:00:00.000Z' });
  await seedList(listId(7), { child_name: 'Gemma', status: 'done', created_at: '2026-11-24T10:00:00.000Z' });
  await page.goto('/lists');

  await search(page).fill('mm');
  await search(page).press('Enter');
  await expect(page).toHaveURL(/\/lists\?q=mm$/);
  expect(await names(page)).toEqual(['Emma', 'Gemma']);
  await expect(search(page)).toHaveValue('mm');
  await expect(filters(page).getByRole('link')).toHaveText([
    'All 2',
    'To review 1',
    'Confirmed 0',
    'Failed 1',
    'Reading 0',
    'Waiting 0',
  ]);
  // The heading still counts every list.
  await expect(page.getByText('7 lists, 2 to review')).toBeVisible();

  await search(page).fill('EMMA');
  await search(page).press('Enter');
  expect(await names(page)).toEqual(['Emma', 'Gemma']);
  await search(page).fill('emma');
  await search(page).press('Enter');
  expect(await names(page)).toEqual(['Emma', 'Gemma']);
  await search(page).fill('  Ge ');
  await search(page).press('Enter');
  expect(await names(page)).toEqual(['Gemma']);
});

test('A13: searching inside a filter keeps the filter, and choosing a filter keeps the search', async ({ page }) => {
  await seedList(listId(1), { child_name: 'Emma', status: 'done', created_at: '2026-11-30T10:00:00.000Z' });
  await seedList(listId(2), { child_name: 'Emmet', status: 'failed', created_at: '2026-11-29T10:00:00.000Z' });
  await seedList(listId(3), { child_name: 'Zoe', status: 'failed', created_at: '2026-11-28T10:00:00.000Z' });

  await page.goto('/lists?status=failed');
  await search(page).fill('emm');
  await search(page).press('Enter');
  await expect(page).toHaveURL(/q=emm&status=failed$|status=failed&q=emm$/);
  expect(await names(page)).toEqual(['Emmet']);

  await filter(page, 'All').click();
  await expect(page).toHaveURL(/\/lists\?q=emm$/);
  expect(await names(page)).toEqual(['Emma', 'Emmet']);
  await expect(search(page)).toHaveValue('emm');
});

test('A14: * and ? in a search are plain characters, not wildcards, and a backslash is too', async ({ page }) => {
  await seedList(listId(1), { child_name: 'Ada', created_at: '2026-11-30T10:00:00.000Z' });
  await seedList(listId(2), { child_name: 'A*a', created_at: '2026-11-29T10:00:00.000Z' });
  await seedList(listId(3), { child_name: 'Who?', created_at: '2026-11-28T10:00:00.000Z' });
  await seedList(listId(4), { child_name: 'Bo\\b', created_at: '2026-11-27T10:00:00.000Z' });

  await page.goto('/lists?q=*');
  expect(await names(page)).toEqual(['A*a']);
  await page.goto('/lists?q=A*a');
  expect(await names(page)).toEqual(['A*a']);
  await page.goto('/lists?q=%3F');
  expect(await names(page)).toEqual(['Who?']);
  await page.goto('/lists?q=Ad%3F');
  await expect(page.getByRole('heading', { name: 'No lists for “Ad?”' })).toBeVisible();
  await page.goto('/lists?q=' + encodeURIComponent('\\'));
  expect(await names(page)).toEqual(['Bo\\b']);

  // What the app sent is escaped, and it used a case-insensitive wildcard.
  const sent = (await fakeEs.state()).requests
    .filter((r) => r.path.endsWith('/_search'))
    .map(
      (r) => (r.body as { query: { wildcard?: { child_name: { value: string; case_insensitive: boolean } } } }).query,
    );
  expect(sent[0].wildcard?.child_name).toEqual({ value: '*\\**', case_insensitive: true });
});

test('A15: a name search sends one search for the page, with the 20-per-page size', async ({ page }) => {
  await seedMixed();
  await page.goto('/lists?q=a&status=review&page=1');
  const searches = (await fakeEs.state()).requests.filter((r) => r.path.endsWith('/_search'));
  expect(searches).toHaveLength(1);
  expect(searches[0].body).toMatchObject({ from: 0, size: 20, track_total_hits: true });
});

test('A16: with no matches the page names the search and Clear search shows every list again', async ({ page }) => {
  await seedMixed();
  await page.goto('/lists?q=Zed&status=failed');
  await expect(page.getByRole('heading', { name: 'No lists for “Zed”' })).toBeVisible();
  await expect(page.getByText('Check the spelling, or clear the search to see every list.')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  // Search is still available, and the filter is kept when clearing.
  await page.getByRole('link', { name: 'Clear search' }).click();
  await expect(page).toHaveURL(/\/lists\?status=failed$/);
  expect(await names(page)).toEqual(['Ben']);
});

test('A17: an empty filter says so and Show all lists leaves it', async ({ page }) => {
  await seedList(listId(1), { child_name: 'Ada' });
  await page.goto('/lists');
  await filter(page, 'Failed').click();
  await expect(page.getByRole('heading', { name: 'No failed lists' })).toBeVisible();
  await expect(filters(page).locator('a[aria-current="true"]')).toHaveText('Failed 0');
  await page.getByRole('link', { name: 'Show all lists' }).click();
  await expect(page).toHaveURL(/\/lists$/);
  expect(await names(page)).toEqual(['Ada']);
});

test('A18: with no lists at all the page says so and New list leads to the form', async ({ page }) => {
  await page.goto('/lists');
  await expect(page.getByRole('heading', { name: 'No lists yet' })).toBeVisible();
  await expect(page.getByRole('search')).toHaveCount(0);
  await page.locator('.table-panel').getByRole('link', { name: 'New list' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('A19: when Elasticsearch has no lists index the page shows an error instead of crashing', async ({ page }) => {
  await fakeEs.configure({ searchMissing: true });
  const res = await page.goto('/lists');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load the lists' })).toBeVisible();
  await expect(page.getByText('Check that Elasticsearch is running and set up')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
});

test.describe('pagination', () => {
  test('A20: 45 lists are 20 per page, newest first, with a pager and the right range', async ({ page }) => {
    await seedMany(45);
    await page.goto('/lists');

    expect(await names(page)).toEqual(Array.from({ length: 20 }, (_, i) => `Child ${String(i).padStart(2, '0')}`));
    await expect(footer(page)).toContainText('Showing 1 to 20 of 45 lists');
    await expect(page.getByText('Page 1 of 3')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'Previous page' })).toHaveCount(0);
    await expect(page.getByText('45 lists, 45 to review')).toBeVisible();

    await page.getByRole('link', { name: 'Next page' }).click();
    await expect(page).toHaveURL(/\/lists\?page=2$/);
    expect(await names(page)).toEqual(Array.from({ length: 20 }, (_, i) => `Child ${i + 20}`));
    await expect(footer(page)).toContainText('Showing 21 to 40 of 45 lists');

    await page.getByRole('link', { name: 'Next page' }).click();
    await expect(page.getByText('Page 3 of 3')).toBeVisible();
    expect(await names(page)).toEqual(['Child 40', 'Child 41', 'Child 42', 'Child 43', 'Child 44']);
    await expect(footer(page)).toContainText('Showing 41 to 45 of 45 lists');
    await expect(page.getByRole('link', { name: 'Next page' })).toHaveCount(0);

    await page.getByRole('link', { name: 'Previous page' }).click();
    await expect(page.getByText('Page 2 of 3')).toBeVisible();

    const searches = (await fakeEs.state()).requests.filter((r) => r.path.endsWith('/_search'));
    expect(searches.map((r) => (r.body as { from: number }).from)).toEqual([0, 20, 40, 20]);
  });

  test('A21: exactly 20 lists is one page, 21 is two', async ({ page }) => {
    await seedMany(20);
    await page.goto('/lists');
    await expect(footer(page)).toContainText('Showing all 20 lists');
    await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(0);

    await seedList(listId(99), { child_name: 'Last', created_at: '2026-01-01T00:00:00.000Z' });
    await page.goto('/lists');
    await expect(page.getByText('Page 1 of 2')).toBeVisible();
    await page.goto('/lists?page=2');
    expect(await names(page)).toEqual(['Last']);
  });

  test('A22: the pager keeps the search and the filter, and the numbers follow them', async ({ page }) => {
    await seedMany(45, (i) => ({
      child_name: i % 2 === 0 ? `Even ${i}` : `Odd ${i}`,
      status: i % 5 === 0 ? 'failed' : 'done',
    }));
    // 23 "Even", of which i%5==0 and even: 0,10,...,40 = 5 failed.
    await page.goto('/lists?q=even');
    await expect(footer(page)).toContainText('Showing 1 to 20 of 23 lists');
    await page.getByRole('link', { name: 'Next page' }).click();
    await expect(page).toHaveURL(/\/lists\?q=even&page=2$/);
    expect(await names(page)).toEqual(['Even 40', 'Even 42', 'Even 44']);
    await expect(footer(page)).toContainText('Showing 21 to 23 of 23 lists');

    await page.goto('/lists?status=failed');
    // 0,5,...,40 = 9 failed.
    await expect(footer(page)).toContainText('Showing all 9 lists');
    await expect(filter(page, 'Failed')).toContainText('9');
  });

  test('A23: a page past the end redirects to the last page, keeping search and filter', async ({ page }) => {
    await seedMany(45);
    await page.goto('/lists?page=9');
    await expect(page).toHaveURL(/\/lists\?page=3$/);
    await expect(page.getByText('Page 3 of 3')).toBeVisible();
    expect(await names(page)).toHaveLength(5);

    await page.goto('/lists?q=child&status=review&page=50');
    await expect(page).toHaveURL(/\/lists\?q=child&status=review&page=3$/);
    await expect(page.getByText('Page 3 of 3')).toBeVisible();
  });

  test('A24: junk parameters fall back to the defaults, and a huge page number cannot reach past the 10,000 window', async ({
    page,
  }) => {
    await seedMany(3);
    for (const qs of ['page=0', 'page=-2', 'page=abc', 'status=bogus', 'status=done']) {
      const res = await page.goto(`/lists?${qs}`);
      expect(res?.status(), qs).toBe(200);
      expect(await names(page), qs).toHaveLength(3);
    }
    // Page 999999 is capped to 500 (from 9,980), which the fake accepts, then there is nothing: it is not an error.
    const res = await page.goto('/lists?page=999999');
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('alert').filter({ hasText: 'Could not load' })).toHaveCount(0);
    expect(await names(page)).toHaveLength(3);
    expect(page.url()).not.toContain('999999');
  });

  test('A25: a search of more than 100 characters is cut, not an error', async ({ page }) => {
    await seedMany(2);
    const res = await page.goto('/lists?q=' + 'a'.repeat(300));
    expect(res?.status()).toBe(200);
    const sent = (await fakeEs.state()).requests.filter((r) => r.path.endsWith('/_search')).at(-1)!;
    const value = (sent.body as { query: { wildcard: { child_name: { value: string } } } }).query.wildcard.child_name
      .value;
    expect(value).toBe(`*${'a'.repeat(100)}*`);
  });
});

test.describe('upload details and back link on the list page', () => {
  test('A26: under the photo, the page says when the list was uploaded (UTC) and from where', async ({ page }) => {
    await seedList(listId(1), { child_name: 'Ada', source: 'camera', created_at: '2026-11-30T09:14:00.000Z' });
    await seedList(listId(2), { child_name: 'Ben', source: 'upload', created_at: '2026-12-01T23:59:00.000Z' });

    await page.goto(`/lists/${listId(1)}`);
    const details = page.locator('.upload-details');
    await expect(details).toBeVisible();
    await expect(details.locator('dt')).toHaveText(['Uploaded', 'From']);
    await expect(details.locator('time')).toHaveText('30 Nov 2026, 09:14');
    await expect(details.locator('time')).toHaveAttribute('datetime', '2026-11-30T09:14:00.000Z');
    await expect(details.locator('dd').nth(1)).toHaveText('Camera');
    // It sits below the photo.
    const photo = await page.locator('.letter').boundingBox();
    const box = await details.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(photo!.y + photo!.height - 1);

    await page.goto(`/lists/${listId(2)}`);
    await expect(details.locator('dd').nth(1)).toHaveText('Upload');
    await expect(details.locator('time')).toHaveText('1 Dec 2026, 23:59');
  });

  test('A27: a list uploaded through the form shows its details, with no hydration errors', async ({ page }) => {
    const problems: string[] = [];
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    const id = await uploadList(page, 'Hal');
    await expect(page.locator('.upload-details dd').nth(1)).toHaveText('Upload');
    await expect(page.locator('.upload-details time')).toHaveAttribute('datetime', /^\d{4}-\d\d-\d\dT/);
    expect(problems).toEqual([]);
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test('A28: the back link says All lists and goes to the All lists page, with no New list back link', async ({
    page,
  }) => {
    await seedList(listId(1), { child_name: 'Ada' });
    await page.goto(`/lists/${listId(1)}`);
    const back = page.locator('a.back');
    await expect(back).toHaveText('All lists');
    await expect(back).toHaveAttribute('href', '/lists');
    await back.click();
    await expect(page).toHaveURL(/\/lists$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('All lists');
  });
});

test.describe('phone layout (375px)', () => {
  test.use({ viewport: { width: 375, height: 700 } });

  test('A29: the table becomes rows, nothing scrolls sideways, and the From column stays visible', async ({ page }) => {
    await seedMixed();
    await seedList(listId(6), {
      child_name: 'A very long name that goes on and on and on without any end in sight at all',
      status: 'failed',
      error: 'x'.repeat(160),
      created_at: '2026-11-25T10:00:00.000Z',
    });
    for (const path of ['/lists', '/lists?status=failed', '/lists?q=zzz']) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }

    await page.goto('/lists');
    await expect(page.getByRole('columnheader', { name: 'Child' })).toBeAttached();
    await expect(rows(page).nth(0).getByText('Camera')).toBeVisible();
    await expect(rows(page).nth(0).locator('time')).toBeVisible();
    await expect(rows(page).nth(0).getByText('To review')).toBeVisible();
    // Row layout: the table is no longer laid out as a table.
    expect(await page.locator('table tbody').evaluate((el) => getComputedStyle(el).display)).toBe('block');
    // The filters are chips that scroll sideways inside their own box, not the page.
    await expect(filter(page, 'To review')).toBeAttached();
  });

  test('A30: the search, filters, a row and the pager all work with a tap', async ({ page }) => {
    await seedMany(25);
    await page.goto('/lists');
    await search(page).fill('child 2');
    await search(page).press('Enter');
    await expect(page).toHaveURL(/q=child\+2$/);
    expect(await names(page)).toEqual(['Child 20', 'Child 21', 'Child 22', 'Child 23', 'Child 24']);
    await page.goto('/lists');
    await page.getByRole('link', { name: 'Next page' }).click();
    await expect(page.getByText('Page 2 of 2')).toBeVisible();
    await page.getByRole('link', { name: 'Child 20' }).click();
    await expect(page).toHaveURL(new RegExp(`/lists/${listId(20)}$`));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('A31: the list page keeps the upload details and back link without sideways scroll', async ({ page }) => {
    await seedList(listId(1), { child_name: 'Ada', source: 'camera' });
    await page.goto(`/lists/${listId(1)}`);
    await expect(page.locator('.upload-details')).toBeVisible();
    await expect(page.locator('a.back')).toHaveText('All lists');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveCount(2);
  });
});

/** What a text input looks like to the person: the parts of its style that make it a visible, comfortable field. */
const fieldStyle = (el: Element) => {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return {
    height: Math.round(r.height),
    border: `${s.borderTopWidth} ${s.borderTopStyle}`,
    radius: s.borderTopLeftRadius,
    background: s.backgroundColor,
    fontSize: s.fontSize,
    appearance: s.appearance,
  };
};

test.describe('the search box matches the other inputs', () => {
  test('A32: it is as tall, bordered, rounded and filled as the name field on the home page, with room for its icon', async ({
    page,
  }) => {
    await seedMixed();
    await page.goto('/');
    const reference = await page.locator("input[type='text']").first().evaluate(fieldStyle);
    await page.goto('/lists');
    const box = search(page);
    const style = await box.evaluate(fieldStyle);
    expect(style.height).toBeGreaterThanOrEqual(40);
    expect(style).toMatchObject({
      height: reference.height,
      border: reference.border,
      radius: reference.radius,
      background: reference.background,
      fontSize: reference.fontSize,
    });
    // Not the browser's own search-field styling, and the text starts clear of the magnifier.
    expect(style.appearance).toBe('none');
    const inputBox = (await box.boundingBox())!;
    const iconBox = (await page.locator('.search svg').boundingBox())!;
    expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(inputBox.x + 36);
    expect(await box.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThanOrEqual(36);
  });

  test('A33: it is wide enough to read its hint, and on a phone it fills the row', async ({ page }) => {
    await seedMixed();
    await page.goto('/lists');
    const wide = (await search(page).boundingBox())!;
    expect(wide.width).toBeGreaterThanOrEqual(260);
    await page.setViewportSize({ width: 375, height: 700 });
    const phone = (await search(page).boundingBox())!;
    expect(phone.width).toBeGreaterThanOrEqual(375 - 2 * 16 - 1);
    expect(phone.height).toBeGreaterThanOrEqual(40);
  });

  test('A34: it shows a focus indicator when it has focus', async ({ page }) => {
    await seedMixed();
    await page.goto('/lists');
    await search(page).focus();
    const focus = await search(page).evaluate((el) => {
      const s = getComputedStyle(el);
      return { shadow: s.boxShadow, border: s.borderTopColor };
    });
    expect(focus.shadow).not.toBe('none');
  });
});

test.describe('the From column is on screen at every width', () => {
  for (const width of [375, 560, 561, 700, 860, 1280]) {
    test(`A35: at ${width}px every row says Camera or Upload, with its icon, inside the page (${width})`, async ({
      page,
    }) => {
      await seedMixed(); // Ada is camera, the rest are uploads
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/lists');
      const sources = page.locator('table tbody .source');
      await expect(sources).toHaveCount(5);
      await expect(sources).toHaveText(['Camera', 'Upload', 'Upload', 'Upload', 'Upload']);
      for (let i = 0; i < 5; i++) {
        const cell = sources.nth(i);
        await expect(cell).toBeVisible();
        await expect(cell.locator('svg')).toBeVisible();
        const box = (await cell.boundingBox())!;
        expect(box.width, `row ${i}`).toBeGreaterThan(0);
        expect(box.x, `row ${i}`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `row ${i}`).toBeLessThanOrEqual(width);
        // It never sits on top of the status badge beside it.
        const badge = (await rows(page).nth(i).locator('.badge').boundingBox())!;
        const apart =
          box.x + box.width <= badge.x + 0.5 ||
          badge.x + badge.width <= box.x + 0.5 ||
          box.y + box.height <= badge.y ||
          badge.y + badge.height <= box.y;
        expect(apart, `row ${i} overlaps its badge`).toBe(true);
      }
      // With a table, the column has a header too.
      if (width > 560) await expect(page.getByRole('columnheader', { name: 'From' })).toBeVisible();
    });
  }
});

test('A36: a list stored without a created date still opens, and says the upload time is unknown', async ({ page }) => {
  await seedList(listId(1), { child_name: 'Ada', source: 'camera', created_at: undefined });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const response = await page.goto(`/lists/${listId(1)}`);
  expect(response?.status()).toBe(200);
  await expect(page.locator('.upload-details dd').first()).toHaveText('Unknown');
  await expect(page.locator('.upload-details dd').nth(1)).toHaveText('Camera');
  expect(errors).toEqual([]);
});
