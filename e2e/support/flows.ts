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
  await page.waitForURL(/\/lists\/[A-Za-z0-9_-]+$/);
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
    source?: 'camera' | 'upload';
    created_at?: string;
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

/** A deterministic id for the nth seeded list. */
export const listId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * Seeds `count` lists, newest first: list 0 is the newest and each next one is a minute older, so the order on the All
 * lists page is known. `make` picks each list's fields. Ids come from `listId`.
 */
export async function seedMany(
  count: number,
  make: (i: number) => Parameters<typeof seedList>[1] = (i) => ({ child_name: `Child ${String(i).padStart(2, '0')}` }),
) {
  const newest = Date.parse('2026-11-30T12:00:00.000Z');
  for (let start = 0; start < count; start += 10) {
    await Promise.all(
      Array.from({ length: Math.min(10, count - start) }, (_, k) => {
        const i = start + k;
        return seedList(listId(i), { created_at: new Date(newest - i * 60_000).toISOString(), ...make(i) });
      }),
    );
  }
}
