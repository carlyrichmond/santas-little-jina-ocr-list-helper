import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { seedList } from './support/flows';

const ID = '66666666-6666-4666-8666-666666666666';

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

test('E15: no serious accessibility violations on the home page, in each state', async ({ page }) => {
  await page.goto('/');
  await expectNoSeriousViolations(page, 'home, empty');

  await page.getByRole('button', { name: /Upload scan/ }).click();
  await expectNoSeriousViolations(page, 'home, choosing a file');

  await seedList(ID, { child_name: 'Emma' });
  await page.goto('/');
  await expectNoSeriousViolations(page, 'home, with recent lists');
});

test('E15: no serious accessibility violations on the list page, in each state', async ({ page }) => {
  await seedList(ID, { status: 'done' });
  await page.goto(`/lists/${ID}`);
  await expectNoSeriousViolations(page, 'list, done');

  await page.getByRole('button', { name: 'Edit transcript' }).click();
  await expectNoSeriousViolations(page, 'list, editing');
  await page.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Confirm transcript' }).click();
  await expect(page.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();
  await expectNoSeriousViolations(page, 'list, confirmed');

  await seedList(ID, { status: 'failed', ocr_markdown: '', error: 'Could not read the list. Please try again.' });
  await page.goto(`/lists/${ID}`);
  await expectNoSeriousViolations(page, 'list, failed');
});

test('E16: the whole journey can be done with the keyboard alone, with visible focus', async ({
  page,
  browserName,
}) => {
  test.skip(browserName === 'webkit', 'Safari does not tab to buttons by default');
  await seedList(ID);
  await page.goto('/');

  await page.getByLabel("Child's first name").focus();
  await page.keyboard.type('Emma');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /Take photo/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: /Upload scan/ })).toBeFocused();

  // Every focused control draws a focus indicator.
  const outline = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement!);
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), shadow: s.boxShadow };
  });
  expect(outline.style !== 'none' || outline.shadow !== 'none').toBe(true);

  // A list page: Edit comes before Confirm, and Enter confirms.
  await page.goto(`/lists/${ID}`);
  await page.getByRole('button', { name: 'Edit transcript' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Confirm transcript' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Edit transcript' })).toBeFocused();
});

for (const [name, width, height] of [
  ['phone', 375, 700],
  ['desktop', 1280, 800],
] as const) {
  test(`E18: no horizontal scrolling on a ${name} (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedList(ID, { ocr_markdown: '- ' + 'a very long word '.repeat(20) });
    for (const path of ['/', `/lists/${ID}`]) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  });
}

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

test('E19: with reduced motion the reading animations are switched off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeEs.configure({ ocrDelayMs: 3000 });
  await seedList(ID, { status: 'pending', ocr_markdown: '' });
  await page.goto(`/lists/${ID}`);
  const bar = page.locator('.progress span');
  await expect(bar).toBeVisible();
  expect(await bar.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});
