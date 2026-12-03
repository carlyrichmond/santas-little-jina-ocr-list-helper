import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';

test.beforeEach(async () => {
  await fakeEs.reset();
});

// Runs in the `chromium-camera` project, which has Chromium's built-in fake camera (a test pattern) and permission.
test('E9: take a photo with the camera, retake it, and read the list', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel("Child's first name").fill('Emma');
  await page.getByRole('button', { name: /Take photo/ }).click();

  const video = page.locator('video');
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Capture photo' }).click();
  await expect(page.getByAltText('Preview of the captured list')).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);

  await page.getByRole('button', { name: 'Retake' }).click();
  await page.getByRole('button', { name: /Take photo/ }).click();
  await expect.poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Capture photo' }).click();
  await page.getByRole('button', { name: 'Read the list' }).click();

  await page.waitForURL(/\/lists\/[A-Za-z0-9_-]+$/);
  await expect(page.locator('.transcript')).toContainText('A red bicycle');
  const stored = Object.values((await fakeEs.state()).docs)[0];
  expect(stored).toMatchObject({ source: 'camera', image_content_type: 'image/jpeg' });
});
