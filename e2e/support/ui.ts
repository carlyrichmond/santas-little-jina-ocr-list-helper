import { expect, type Locator, type Page } from '@playwright/test';

/**
 * How the tests find things on the list page. One place, so a change to the markup is fixed once.
 * Prefer roles and visible text; the transcript has neither, so it is found by its class here and nowhere else.
 */
export const transcriptRegion = (page: Page) => page.getByRole('region', { name: /transcript/i });
export const transcript = (page: Page) => page.locator('.transcript');

/** A status badge by its exact label: "Waiting", "Reading", "To review", "Confirmed" or "Failed". */
export const badge = (page: Page, label: string) => transcriptRegion(page).getByText(label, { exact: true });

/** The app's own alerts. Next's route announcer is also `role="alert"` (it holds the page title after a navigation). */
export const alerts = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');

export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });

/** Presses Tab until `target` has focus, like a keyboard user. Fails if it is not reached. */
export async function tabTo(page: Page, target: Locator, max = 40) {
  for (let i = 0; i < max; i++) {
    if ((await target.count()) > 0 && (await target.evaluate((el) => el === document.activeElement))) {
      // A keyboard user must be able to see where they are.
      const ring = await target.evaluate((el) => {
        const s = getComputedStyle(el);
        return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0
          ? 'outline'
          : s.boxShadow !== 'none'
            ? 'shadow'
            : '';
      });
      expect(ring, 'the focused control has a visible focus indicator').not.toBe('');
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

export const focusedTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName ?? 'none');
