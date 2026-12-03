import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { solidPng } from './support/fixtures';
import { listId, seedList, seedMany } from './support/flows';
import { alerts, button, tabTo } from './support/ui';

const ID = '66666666-6666-4666-8666-666666666666';
const EDITOR = /Fix anything Jina misread/;

test.beforeEach(async () => {
  await fakeEs.reset();
});

async function expectNoSeriousViolations(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length} node(s), first: ${v.nodes[0]?.target})`),
    label,
  ).toEqual([]);
}

// The same checks in both colour schemes: the dark palette has its own, partly derived, colours, so contrast can fail
// there while passing in light.
for (const scheme of ['light', 'dark'] as const) {
  test.describe(`E15: accessibility, ${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });

    test('home page, in each state', async ({ page }) => {
      await page.goto('/');
      await expectNoSeriousViolations(page, 'home, empty');

      await button(page, /Upload scan/).click();
      await expectNoSeriousViolations(page, 'home, choosing a file');
    });

    // One list of every kind, so every badge colour is checked.
    test('home page, with a list of every status', async ({ page }) => {
      await seedList('11111111-1111-4111-8111-111111111111', { child_name: 'Ada', status: 'done' });
      await seedList('22222222-2222-4222-8222-222222222222', { child_name: 'Ben', status: 'failed' });
      await seedList('33333333-3333-4333-8333-333333333333', {
        child_name: 'Cal',
        confirmed_at: new Date().toISOString(),
      });
      await seedList('44444444-4444-4444-8444-444444444444', {
        child_name: 'Dee',
        status: 'pending',
        ocr_markdown: '',
      });
      await page.goto('/');
      await expect(page.getByText('To review', { exact: true })).toBeVisible();
      await expectNoSeriousViolations(page, 'home, with a list of every status');
    });

    test('all lists page, in each state', async ({ page }) => {
      await page.goto('/lists');
      await expectNoSeriousViolations(page, 'all lists, no lists yet');

      await seedMany(25, (i) => ({
        child_name: `Child ${i}`,
        source: i % 2 ? 'camera' : 'upload',
        status: (['done', 'failed', 'pending', 'processing', 'done'] as const)[i % 5],
        confirmed_at: i % 5 === 4 ? new Date().toISOString() : null,
        error: i % 5 === 1 ? 'The photo was too blurry to read.' : undefined,
      }));
      await page.goto('/lists');
      await expect(page.getByText('To review').first()).toBeVisible();
      await expectNoSeriousViolations(page, 'all lists, a page of every status with a pager');

      await page.goto('/lists?status=failed');
      await expectNoSeriousViolations(page, 'all lists, a filter');

      await page.goto('/lists?q=zzz');
      await expect(page.getByRole('heading', { name: /No lists for/ })).toBeVisible();
      await expectNoSeriousViolations(page, 'all lists, no match');

      await fakeEs.configure({ searchMissing: true });
      await page.goto('/lists');
      await expect(page.getByRole('alert').filter({ hasText: 'Could not load the lists' })).toBeVisible();
      await expectNoSeriousViolations(page, 'all lists, Elasticsearch down');
    });

    test('list page, in each state', async ({ page }) => {
      await seedList(ID);
      await page.goto(`/lists/${ID}`);
      await expectNoSeriousViolations(page, 'list, to review');

      await button(page, 'Edit transcript').click();
      await expectNoSeriousViolations(page, 'list, editing');
      await button(page, 'Cancel').click();

      await button(page, 'Confirm transcript').click();
      await expect(page.getByText('This list appears in search.')).toBeVisible();
      await expectNoSeriousViolations(page, 'list, confirmed');

      await button(page, 'Edit transcript').click();
      await expect(page.getByText('This list is confirmed')).toBeVisible();
      await expectNoSeriousViolations(page, 'list, editing a confirmed list (warning callout)');
      await button(page, 'Cancel').click();

      await seedList(ID, { status: 'failed', ocr_markdown: '', error: 'Could not read the list. Please try again.' });
      await page.goto(`/lists/${ID}`);
      await expectNoSeriousViolations(page, 'list, failed');
    });

    test('list page, stale callout', async ({ page }) => {
      await seedList(ID, { ocr_markdown: '- A red bicycle' });
      await page.goto(`/lists/${ID}`);
      await seedList(ID, { ocr_markdown: '- changed in another tab' }); // behind this tab's back
      await button(page, 'Confirm transcript').click();
      await expect(alerts(page)).toContainText('changed somewhere else');
      await expectNoSeriousViolations(page, 'list, stale');
    });
  });
}

test('E16: the whole journey can be done with the keyboard: Tab, Enter and typing', async ({ page }) => {
  await page.goto('/');

  await tabTo(page, page.getByLabel("Child's first name"));
  await page.keyboard.type('Emma');
  await tabTo(page, button(page, /Upload scan/));
  await page.keyboard.press('Enter');

  // Choosing a file is the one thing a test cannot do with keys: the operating system's file dialog is not the page.
  const file = page.getByLabel('Scan of the letter');
  await tabTo(page, file);
  await file.setInputFiles({ name: 'l.png', mimeType: 'image/png', buffer: solidPng(300, 200) });
  await expect(page.getByAltText('Preview of the captured list')).toBeVisible();

  await tabTo(page, button(page, 'Read the list'));
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/lists\/[A-Za-z0-9_-]+$/);
  await expect(page.getByText('To review', { exact: true })).toBeVisible();

  // Edit: Enter opens it, typing changes it, and the keys reach Save and confirm.
  await tabTo(page, button(page, 'Edit transcript'));
  await page.keyboard.press('Enter');
  const editor = page.getByLabel(EDITOR);
  await expect(editor).toBeVisible();
  await tabTo(page, editor);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('- A keyboard-only bicycle');
  await tabTo(page, button(page, 'Save and confirm'));
  await page.keyboard.press('Enter');

  await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();
  await expect(button(page, 'Edit transcript')).toBeFocused();
  const stored = Object.values((await fakeEs.state()).docs)[0];
  expect(stored.ocr_semantic).toBe('- A keyboard-only bicycle');
});

for (const [name, width, height] of [
  ['phone', 375, 700],
  ['desktop', 1280, 800],
] as const) {
  test(`E18: no horizontal scrolling on a ${name} (${width}px), including the editor`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedList(ID, { ocr_markdown: '- ' + 'a very long word '.repeat(20) });
    for (const path of ['/', '/lists', `/lists/${ID}`]) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
    await button(page, 'Edit transcript').click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test('E16: the All lists page can be used with the keyboard: search, filter, open a list, go back', async ({
  page,
}) => {
  await seedMany(25, (i) => ({
    child_name: `Child ${String(i).padStart(2, '0')}`,
    status: i === 3 ? 'failed' : 'done',
  }));
  await page.goto('/lists');

  const nav = page.getByRole('navigation', { name: 'Main' });
  await tabTo(page, nav.getByRole('link', { name: 'All lists' }));

  // Search: type, Enter submits the form.
  const box = page.getByRole('searchbox', { name: "Search by child's name" });
  await tabTo(page, box);
  await page.keyboard.type('child 0');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/q=child\+0$/);

  // A filter link.
  await tabTo(page, page.getByRole('navigation', { name: 'Filter by status' }).getByRole('link', { name: /^Failed/ }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/status=failed/);
  await expect(page.locator('table tbody tr')).toHaveCount(1);

  // The name link in a row, then the back link on the list page.
  await tabTo(page, page.getByRole('link', { name: 'Child 03' }));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/lists/${listId(3)}$`));
  await tabTo(page, page.locator('a.back'));
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('All lists');
});

test('E16: the pager is reachable with the keyboard', async ({ page }) => {
  await seedMany(25);
  await page.goto('/lists');
  await tabTo(page, page.getByRole('link', { name: 'Next page' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Page 2 of 2')).toBeVisible();
});

test('E18: on a phone the photo and the transcript stack, on a desktop they sit side by side', async ({ page }) => {
  await seedList(ID);
  const positions = async () =>
    page.evaluate(() => {
      const a = document.querySelector('.letter')!.getBoundingClientRect();
      const b = document.querySelector('.transcript')!.getBoundingClientRect();
      return { sideBySide: b.left >= a.right - 1 };
    });

  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto(`/lists/${ID}`);
  expect((await positions()).sideBySide).toBe(false);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/lists/${ID}`);
  expect((await positions()).sideBySide).toBe(true);
});

test('E18: on a phone the editor puts the main action on top and every button is full width', async ({ page }) => {
  await seedList(ID);
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto(`/lists/${ID}`);
  await button(page, 'Edit transcript').click();
  const boxes = await Promise.all(
    ['Save and confirm', 'Save transcript', 'Cancel'].map(async (n) => (await button(page, n).boundingBox())!),
  );
  expect(boxes[0].y).toBeLessThan(boxes[1].y);
  expect(boxes[1].y).toBeLessThan(boxes[2].y);
  expect(Math.round(boxes[0].width)).toBe(Math.round(boxes[2].width));
});

test('E19: with reduced motion the reading animations are switched off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeEs.configure({ ocrDelayMs: 3000 });
  await seedList(ID, { status: 'pending', ocr_markdown: '' });
  await page.goto(`/lists/${ID}`);
  const bar = page.locator('.progress span');
  await expect(bar).toBeVisible();
  expect(await bar.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});
