import { expect, test } from '@playwright/test';

// The default `chromium` project has no camera permission and no fake device, so asking for the camera fails.
test('E10: with no camera available the form falls back to choosing a photo', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Take photo/ }).click();
  await expect(page.getByLabel('Photo of the letter')).toBeVisible();
  await expect(page.getByText("Live camera isn't available here")).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
});
