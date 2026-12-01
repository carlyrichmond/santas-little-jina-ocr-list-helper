/**
 * One end-to-end pass against a real Elasticsearch deployment and the real OCR and embedding endpoints:
 * upload a letter, wait for the transcript, edit it, confirm it, and check the document in the index.
 *
 * Opt-in: `npm run test:e2e:live` (run `npm run setup-es` first). It costs a few OCR and embedding calls. It creates
 * one list called "E2E smoke" and deletes it by id afterwards, and touches nothing else.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { getClient, LISTS_INDEX } from '../../lib/es';

test.skip(
  !process.env.ES_URL || !process.env.ES_API_KEY,
  'needs ES_URL and ES_API_KEY (run through `npm run test:e2e:live`)',
);

test('E20: upload, read, edit, confirm, and find the confirmed text stored in Elasticsearch', async ({ page }) => {
  let id: string | undefined;
  try {
    await page.goto('/');
    await page.getByLabel("Child's first name").fill('E2E smoke');
    await page.getByRole('button', { name: /Upload scan/ }).click();
    await page.getByLabel('Scan of the letter').setInputFiles({
      name: 'emily-en.png',
      mimeType: 'image/png',
      buffer: await readFile('example-lists/emily-en.png'),
    });
    await page.getByRole('button', { name: 'Read the list' }).click();
    await page.waitForURL(/\/lists\/[0-9a-f-]{36}$/);
    id = new URL(page.url()).pathname.split('/').pop()!;

    await expect(page.locator('.badge-done').first()).toHaveText('Done');
    await expect(page.locator('.transcript')).not.toBeEmpty();

    await page.getByRole('button', { name: 'Edit transcript' }).click();
    const editor = page.getByLabel(/Fix anything Jina misread/);
    const text = (await editor.inputValue()) + '\n\n- A smoke-test toy robot';
    await editor.fill(text);
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('button', { name: 'Confirm transcript' }).click();
    await expect(page.locator('.badge-done', { hasText: 'Confirmed' })).toBeVisible();

    const stored = await getClient().get<{ confirmed_at?: string; ocr_markdown?: string; ocr_semantic?: string }>({
      index: LISTS_INDEX,
      id,
    });
    expect(stored._source?.confirmed_at).toBeTruthy();
    expect(stored._source?.ocr_markdown).toBe(text);
    expect(stored._source?.ocr_semantic).toBe(text);

    // The confirmed text is searchable by meaning (it was embedded on the confirm write).
    await getClient().indices.refresh({ index: LISTS_INDEX });
    const hits = await getClient().search({
      index: LISTS_INDEX,
      query: { semantic: { field: 'ocr_semantic', query: 'robot toy' } },
      size: 50,
    });
    expect(hits.hits.hits.map((h) => h._id)).toContain(id);
  } finally {
    if (id)
      await getClient()
        .delete({ index: LISTS_INDEX, id })
        .catch(() => {});
  }
});
