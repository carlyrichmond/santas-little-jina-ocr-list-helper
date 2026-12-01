import { expect, test } from '@playwright/test';
import { fakeEs } from './support/fake-es-client';
import { seedList, uploadList } from './support/flows';
import { alerts, badge, button, focusedTag, transcript, transcriptRegion } from './support/ui';

const ID = '44444444-4444-4444-8444-444444444444';
const EDITOR = /Fix anything Jina misread/;

test.beforeEach(async () => {
  await fakeEs.reset();
});

test.describe('editing', () => {
  test('E3: edit, save and reload: the edited text is what comes back, and focus returns to Edit', async ({ page }) => {
    await seedList(ID, { ocr_markdown: '- A red bicycle' });
    await page.goto(`/lists/${ID}`);

    await button(page, 'Edit transcript').click();
    const editor = page.getByLabel(EDITOR);
    await expect(editor).toHaveValue('- A red bicycle');
    await editor.fill('- A blue bicycle');
    await button(page, 'Save transcript').click();

    await expect(transcript(page)).toHaveText('- A blue bicycle');
    await expect(button(page, 'Edit transcript')).toBeFocused();
    await page.reload();
    await expect(transcript(page)).toHaveText('- A blue bicycle');
    expect((await fakeEs.state()).docs[ID].ocr_markdown).toBe('- A blue bicycle');
  });

  test('E3: cancel throws the draft away and returns focus to Edit', async ({ page }) => {
    await seedList(ID, { ocr_markdown: '- A red bicycle' });
    await page.goto(`/lists/${ID}`);
    await button(page, 'Edit transcript').click();
    await page.getByLabel(EDITOR).fill('something else');
    await button(page, 'Cancel').click();
    await expect(transcript(page)).toHaveText('- A red bicycle');
    await expect(button(page, 'Edit transcript')).toBeFocused();
    expect((await fakeEs.state()).docs[ID].ocr_markdown).toBe('- A red bicycle');
  });

  test('E3: when saving fails the editor stays open with the draft and an error', async ({ page }) => {
    await seedList(ID, { ocr_markdown: '- A red bicycle' });
    await page.goto(`/lists/${ID}`);
    await button(page, 'Edit transcript').click();
    await page.getByLabel(EDITOR).fill('- precious edit');
    await fakeEs.configure({ saveFails: true });
    await button(page, 'Save transcript').click();

    await expect(alerts(page)).toContainText('Could not save your edits');
    await expect(page.getByLabel(EDITOR)).toHaveValue('- precious edit');
    expect((await fakeEs.state()).docs[ID].ocr_markdown).toBe('- A red bicycle');

    await fakeEs.configure({ saveFails: false });
    await button(page, 'Save transcript').click();
    await expect(transcript(page)).toHaveText('- precious edit');
  });
});

test.describe('confirming', () => {
  test('E4: confirm shows the badge and date, announces it, moves focus to Edit, and survives a reload', async ({
    page,
  }) => {
    await seedList(ID);
    await page.goto(`/lists/${ID}`);
    await expect(badge(page, 'To review')).toBeVisible();

    const status = page.getByRole('status');
    await expect(status).toBeEmpty();
    await button(page, 'Confirm transcript').click();

    await expect(badge(page, 'Confirmed')).toBeVisible();
    await expect(transcriptRegion(page).locator('time')).toHaveAttribute('datetime', /^\d{4}-/);
    await expect(transcriptRegion(page)).toContainText('This list appears in search.');
    await expect(status).toHaveText('Transcript confirmed');
    await expect(button(page, 'Confirm transcript')).toHaveCount(0);
    // The button that had focus has gone: focus must land on a real control, not <body>.
    await expect(button(page, 'Edit transcript')).toBeFocused();

    const stored = (await fakeEs.state()).docs[ID];
    expect(stored.confirmed_at).toEqual(expect.any(String));
    expect(stored.ocr_semantic).toBe('- A red bicycle');

    await page.reload();
    await expect(badge(page, 'Confirmed')).toBeVisible();
    await expect(page.getByRole('status')).toBeEmpty(); // a reload announces nothing
    await expect(button(page, 'Confirm transcript')).toHaveCount(0);
  });

  test('E4: the confirmed date is the same calendar day in every time zone, with no hydration mismatch', async ({
    browser,
  }) => {
    await seedList(ID, { confirmed_at: '2026-12-24T23:30:00.000Z' });
    for (const timezoneId of ['UTC', 'Pacific/Auckland', 'America/Los_Angeles']) {
      const context = await browser.newContext({ timezoneId });
      const page = await context.newPage();
      const problems: string[] = [];
      page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
      await page.goto(`/lists/${ID}`);
      // 23:30 UTC is already the 25th in Auckland: the page must show the UTC day wherever it is opened.
      await expect(transcriptRegion(page).locator('time')).toContainText('24 Dec 2026');
      expect(problems, timezoneId).toEqual([]);
      await context.close();
    }
  });

  test('E4: when confirming fails (the embedding endpoint is down) the error is shown, nothing is stored, and it can be retried', async ({
    page,
  }) => {
    await seedList(ID);
    await page.goto(`/lists/${ID}`);
    await fakeEs.configure({ confirmFails: true });
    await button(page, 'Confirm transcript').click();

    await expect(alerts(page)).toBeVisible();
    await expect(badge(page, 'Confirmed')).toHaveCount(0);
    await expect(button(page, 'Confirm transcript')).toBeVisible();
    expect((await fakeEs.state()).docs[ID].confirmed_at ?? null).toBeNull();

    await fakeEs.configure({ confirmFails: false });
    await button(page, 'Confirm transcript').click();
    await expect(badge(page, 'Confirmed')).toBeVisible();
  });

  test('E5: editing a confirmed list warns first, then un-confirms it, and it can be confirmed again', async ({
    page,
  }) => {
    await seedList(ID);
    await page.goto(`/lists/${ID}`);
    await button(page, 'Confirm transcript').click();
    await expect(badge(page, 'Confirmed')).toBeVisible();

    await button(page, 'Edit transcript').click();
    await expect(page.getByText('This list is confirmed')).toBeVisible();
    await expect(page.getByText(/removes the confirmation and takes the list out of search/)).toBeVisible();
    await page.getByLabel(EDITOR).fill('- A green bicycle');
    await button(page, 'Save transcript').click();

    await expect(badge(page, 'Confirmed')).toHaveCount(0);
    await expect(badge(page, 'To review')).toBeVisible();
    await expect(page.getByText('Edited. Confirm again to add it to search.')).toBeVisible();
    let stored = (await fakeEs.state()).docs[ID];
    expect(stored.confirmed_at).toBeNull();
    expect('ocr_semantic' in stored).toBe(false); // the old vector must not outlive the old text

    await button(page, 'Confirm transcript').click();
    await expect(badge(page, 'Confirmed')).toBeVisible();
    stored = (await fakeEs.state()).docs[ID];
    expect(stored.ocr_semantic).toBe('- A green bicycle');
  });

  test('E5: Save and confirm saves the edit and confirms exactly that text in one step', async ({ page }) => {
    await seedList(ID);
    await page.goto(`/lists/${ID}`);
    await button(page, 'Edit transcript').click();
    await page.getByLabel(EDITOR).fill('- A purple scooter');
    await button(page, 'Save and confirm').click();

    await expect(badge(page, 'Confirmed')).toBeVisible();
    await expect(transcript(page)).toHaveText('- A purple scooter');
    await expect(button(page, 'Edit transcript')).toBeFocused();
    const stored = (await fakeEs.state()).docs[ID];
    expect(stored.ocr_markdown).toBe('- A purple scooter');
    expect(stored.ocr_semantic).toBe('- A purple scooter'); // the embedded text is the saved text, not the old one
    expect(stored.confirmed_at).toEqual(expect.any(String));
  });

  test('E5: if Save and confirm saves but cannot confirm, the text is kept, the error shown and Confirm is offered again', async ({
    page,
  }) => {
    await seedList(ID);
    await page.goto(`/lists/${ID}`);
    await button(page, 'Edit transcript').click();
    await page.getByLabel(EDITOR).fill('- A purple scooter');
    await fakeEs.configure({ confirmFails: true });
    await button(page, 'Save and confirm').click();

    await expect(alerts(page)).toBeVisible();
    await expect(transcript(page)).toHaveText('- A purple scooter');
    await expect(button(page, 'Confirm transcript')).toBeVisible();
    const stored = (await fakeEs.state()).docs[ID];
    expect(stored.ocr_markdown).toBe('- A purple scooter');
    expect(stored.confirmed_at).toBeNull();
  });

  // Kept apart from the test above so that the `fail` annotation can only ever hide the focus check: whatever sets the
  // scene is asserted, without `fail`, in that test.
  test('E5: KNOWN BUG: if Save and confirm saves but cannot confirm, focus is lost to <body>', async ({ page }) => {
    test.fail(true, 'the editor closes with no focus target when the confirm that follows the save fails');
    await seedList(ID);
    await page.goto(`/lists/${ID}`);
    await button(page, 'Edit transcript').click();
    await page.getByLabel(EDITOR).fill('- A purple scooter');
    await fakeEs.configure({ confirmFails: true });
    await button(page, 'Save and confirm').click();
    await expect(alerts(page)).toBeVisible();
    // What it should be. Today focus is on <body>, so a keyboard or screen-reader user loses their place.
    expect(await focusedTag(page)).not.toBe('BODY');
  });
});

test.describe('reading', () => {
  test('E6: when reading fails the error is shown, and Try again succeeds', async ({ page }) => {
    await fakeEs.configure({ ocrMode: 'http-error' });
    await uploadList(page, 'Emma');

    await expect(alerts(page)).toContainText('Could not read the list');
    await expect(badge(page, 'Failed')).toBeVisible();
    await expect(button(page, 'Confirm transcript')).toHaveCount(0);

    await fakeEs.configure({ ocrMode: 'ok' });
    await button(page, 'Try again').click();
    await expect(transcript(page)).toContainText('A red bicycle');
    await expect(badge(page, 'To review')).toBeVisible();
    await expect(alerts(page)).toHaveCount(0);
    expect((await fakeEs.state()).inferenceCalls).toBe(2);
  });

  test('E6: a transcript with no text is a failure the person can retry, not an empty list to review', async ({
    page,
  }) => {
    await fakeEs.configure({ ocrMode: 'empty' });
    await uploadList(page, 'Emma');
    await expect(alerts(page)).toContainText('No text could be read');
    await expect(button(page, 'Try again')).toBeVisible();
  });

  test('E6: an error half way through the stream fails the list, and Try again reads it whole', async ({ page }) => {
    await fakeEs.configure({ ocrMode: 'partial-then-error' });
    await uploadList(page, 'Emma');
    await expect(alerts(page)).toContainText('Could not read the list');
    await expect(badge(page, 'Failed')).toBeVisible();
    expect((await fakeEs.state()).docs[Object.keys((await fakeEs.state()).docs)[0]].status).toBe('failed');

    await fakeEs.configure({ ocrMode: 'ok' });
    await button(page, 'Try again').click();
    await expect(badge(page, 'To review')).toBeVisible();
    await expect(transcript(page)).toContainText('A kitten called Biscuit');
  });

  test('E6: a transcript that arrives in several pieces, one cut mid-line, is put back together exactly', async ({
    page,
  }) => {
    await fakeEs.configure({ ocrMode: 'chunked' });
    const id = await uploadList(page, 'Emma');

    await expect(badge(page, 'To review')).toBeVisible();
    const lines = ['# Dear Santa', '- A red bicycle', '- A telescope', '- A kitten called Biscuit'];
    for (const line of lines) await expect(transcript(page)).toContainText(line);
    expect((await fakeEs.state()).docs[id].ocr_markdown).toBe(lines.join('\n'));
    await page.reload();
    await expect(transcript(page)).toContainText('A kitten called Biscuit');
  });

  test('E12: reloading while the list is being read never runs two readings at the same time', async ({ page }) => {
    await fakeEs.configure({ ocrDelayMs: 1500 });
    await uploadList(page, 'Emma');
    await expect(page.getByText(/^(Waiting|Reading)$/)).toBeVisible();
    await page.reload();

    await expect(transcript(page)).toContainText('A red bicycle');
    await expect(badge(page, 'To review')).toBeVisible();
    const state = await fakeEs.state();
    expect(state.maxInferenceInFlight).toBe(1); // a second paid run must wait for or replace the first, never overlap it
  });
});

test.describe('copy link', () => {
  test('E14: Copy list link puts the full URL on the clipboard', async ({ browser, baseURL }) => {
    await seedList(ID);
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    await page.goto(`/lists/${ID}`);
    await button(page, 'Copy list link').click();
    await expect(button(page, 'List link copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/lists/${ID}`);
    await expect(button(page, 'Copy list link')).toBeVisible({ timeout: 4000 });
    await context.close();
  });

  test('E14: when the clipboard is refused a prompt shows the link instead', async ({ page, baseURL }) => {
    await seedList(ID);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) },
      });
    });
    await page.goto(`/lists/${ID}`);
    // The click waits for the dialog to be handled, so record it in the handler rather than awaiting it separately.
    const seen: { type: string; value: string }[] = [];
    page.on('dialog', async (d) => {
      seen.push({ type: d.type(), value: d.defaultValue() });
      await d.dismiss();
    });
    await button(page, 'Copy list link').click();
    await expect.poll(() => seen).toEqual([{ type: 'prompt', value: `${baseURL}/lists/${ID}` }]);
  });
});
