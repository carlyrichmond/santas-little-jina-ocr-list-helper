import { expect, type Page } from '@playwright/test';
import { fakeEs } from './fake-es-client';
import { smallLetter, solidPng } from './fixtures';

/** Uploads the letter through the real form and waits for the list page. Returns the list id. */
export async function uploadList(
  page: Page,
  name = 'Emma',
  file: { name: string; mimeType: string; buffer: Buffer } = smallLetter(),
): Promise<string> {
  await page.goto('/');
  await page.getByLabel("Child's first name").fill(name);
  await page.getByRole('button', { name: /Upload scan/ }).click();
  await page.getByLabel('Scan of the letter').setInputFiles(file);
  await expect(page.getByAltText('Preview of the captured list')).toBeVisible();
  await page.getByRole('button', { name: 'Read the list' }).click();
  await page.waitForURL(/\/lists\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname.split('/').pop()!;
}

/** Puts a list straight into the fake store, in any state, so a test can start from there. */
export async function seedList(
  id: string,
  doc: {
    child_name?: string;
    status?: string;
    ocr_markdown?: string;
    confirmed_at?: string | null;
    error?: string;
  } = {},
) {
  const now = new Date().toISOString();
  await fakeEs.seed(
    {
      child_name: 'Emma',
      source: 'upload',
      status: 'done',
      ocr_markdown: '- A red bicycle',
      created_at: now,
      updated_at: now,
      image_data: solidPng(60, 40).toString('base64'),
      image_content_type: 'image/png',
      ...doc,
    },
    id,
  );
}

export const transcript = (page: Page) => page.locator('.transcript');
