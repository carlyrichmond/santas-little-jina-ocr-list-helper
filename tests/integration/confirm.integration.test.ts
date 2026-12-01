/**
 * Live test of the confirm step: confirming embeds the transcript, editing removes the embedding.
 * Opt-in: `npm run test:integration` (run `npm run setup-es -- --recreate` first if the lists index predates the
 * `confirmed_at` and `ocr_semantic` fields; that deletes all lists, so use a throwaway deployment).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { getClient, LISTS_INDEX } from '@/lib/es';
import { confirmList, createList, getList, saveTranscript, updateList } from '@/lib/lists';

const enabled = process.env.ES_INTEGRATION === '1';
const created: string[] = [];

// Only the lists this file created are ever deleted.
afterAll(async () => {
  if (!enabled) return;
  await Promise.all(
    created.map((id) =>
      getClient()
        .delete({ index: LISTS_INDEX, id })
        .catch(() => {}),
    ),
  );
});

const photo = { image_data: 'QUJD', image_content_type: 'image/png' };

/** Ids (from this file's lists only) that a vector search for `query` matches. Never matches a user's own lists. */
async function semanticHits(id: string, query: string) {
  const client = getClient();
  await client.indices.refresh({ index: LISTS_INDEX });
  const res = await client.search({
    index: LISTS_INDEX,
    size: 10,
    _source: false,
    query: { bool: { must: { semantic: { field: 'ocr_semantic', query } }, filter: { terms: { _id: [id] } } } },
  });
  return res.hits.hits.map((h) => h._id);
}

/**
 * What the cluster actually embedded: the stored text and the extent of its chunks. A semantic query on a single
 * document matches whatever the query is, so "found" alone cannot tell old text from new. The chunk offsets can:
 * they cover exactly the text that was embedded.
 */
async function embedded(id: string) {
  // A real-time get of a document that has not been refreshed yet does not return its chunks.
  await getClient().indices.refresh({ index: LISTS_INDEX });
  const res = await getClient().get<{
    ocr_semantic?: string;
    _inference_fields?: { ocr_semantic?: { inference?: { chunks?: Record<string, { end_offset: number }[]> } } };
  }>({ index: LISTS_INDEX, id, _source_exclude_vectors: false });
  const chunks = res._source?._inference_fields?.ocr_semantic?.inference?.chunks?.ocr_semantic ?? [];
  return { text: res._source?.ocr_semantic, end: Math.max(...chunks.map((c) => c.end_offset)) };
}

const stored = async (id: string) => getClient().get<Record<string, unknown>>({ index: LISTS_INDEX, id });

describe.skipIf(!enabled)('confirming a transcript (live cluster)', () => {
  it('embeds on confirm, is idempotent, and loses the embedding when the transcript is edited', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);
    const oldText = '- a shiny red bicycle with a bell\n- a box of crayons';
    const newText = '- a fluffy brown teddy bear\n- a jigsaw puzzle of a castle';
    const oldQuery = 'bicycle';
    const newQuery = 'teddy bear';

    // Not embedded before confirming, even though it is done and has a transcript.
    await updateList(id, { status: 'done', ocr_markdown: oldText });
    expect(await semanticHits(id, oldQuery)).toEqual([]);
    expect((await stored(id))._source).not.toHaveProperty('ocr_semantic');

    // Confirm: the text is embedded and found by meaning.
    const first = await confirmList(id, oldText);
    expect(first.kind).toBe('confirmed');
    expect(await semanticHits(id, oldQuery)).toEqual([id]);
    expect(await embedded(id)).toEqual({ text: oldText, end: oldText.length });
    const afterConfirm = await stored(id);
    expect(afterConfirm._source).toMatchObject({ confirmed_at: (first as { confirmed_at: string }).confirmed_at });
    expect(afterConfirm._source).toHaveProperty('ocr_semantic');
    expect((await getList(id))?.confirmed_at).toBe((first as { confirmed_at: string }).confirmed_at);
    expect(await getList(id)).not.toHaveProperty('ocr_semantic');

    // Confirm again: nothing is written.
    const second = await confirmList(id, oldText);
    expect(second).toEqual({
      kind: 'already_confirmed',
      confirmed_at: (first as { confirmed_at: string }).confirmed_at,
    });
    expect((await stored(id))._seq_no).toBe(afterConfirm._seq_no);

    // Edit: unconfirmed, embedding gone, the old text can no longer be found.
    await saveTranscript(id, newText);
    const afterEdit = await stored(id);
    expect(afterEdit._source).toMatchObject({ ocr_markdown: newText, confirmed_at: null });
    expect(afterEdit._source).not.toHaveProperty('ocr_semantic');
    expect(await semanticHits(id, oldQuery)).toEqual([]);
    expect(await semanticHits(id, newQuery)).toEqual([]);

    // Confirm again: the new text is embedded, the old one stays gone.
    expect((await confirmList(id, newText)).kind).toBe('confirmed');
    expect(await semanticHits(id, newQuery)).toEqual([id]);
    // The embedding is of the new text only: no chunk of the old text survives.
    expect(await embedded(id)).toEqual({ text: newText, end: newText.length });
  }, 120_000);

  it('refuses to confirm a list that is not done, and a list that does not exist', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);
    expect(await confirmList(id, 'x')).toEqual({ kind: 'not_ready' });
    expect(await confirmList('integration-no-such-list', 'x')).toEqual({ kind: 'not_found' });
    expect((await stored(id))._source).not.toHaveProperty('ocr_semantic');
  }, 60_000);

  it('refuses stale text: confirming what the person saw before an edit writes nothing', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);
    const seen = '- a shiny red bicycle';
    await updateList(id, { status: 'done', ocr_markdown: seen });
    // Another tab edits the transcript after this person loaded it.
    await saveTranscript(id, '- a fluffy teddy bear');
    const before = await stored(id);

    expect(await confirmList(id, seen)).toEqual({ kind: 'changed' });
    // A difference of one trailing space is a difference too.
    expect(await confirmList(id, '- a fluffy teddy bear ')).toEqual({ kind: 'changed' });

    const after = await stored(id);
    expect(after._seq_no).toBe(before._seq_no);
    expect(after._source).toEqual(before._source);
    expect(after._source).not.toHaveProperty('ocr_semantic');
    expect(after._source).toMatchObject({ confirmed_at: null });
    expect(await semanticHits(id, 'bicycle')).toEqual([]);

    // The current text is accepted.
    expect((await confirmList(id, '- a fluffy teddy bear')).kind).toBe('confirmed');
  }, 60_000);

  it('on a confirmed list, same text is idempotent and different text is changed, and neither writes', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);
    const text = '- a shiny red bicycle';
    await updateList(id, { status: 'done', ocr_markdown: text });
    const first = (await confirmList(id, text)) as { kind: string; confirmed_at: string };
    expect(first.kind).toBe('confirmed');
    const before = await stored(id);
    const chunksBefore = await embedded(id);

    // A stale tab (text from before another tab's edit and confirm) must never be told its text is confirmed.
    expect(await confirmList(id, '- a fluffy teddy bear')).toEqual({ kind: 'changed' });
    // The same text is success and returns the original time.
    expect(await confirmList(id, text)).toEqual({ kind: 'already_confirmed', confirmed_at: first.confirmed_at });

    const after = await stored(id);
    expect(after._seq_no).toBe(before._seq_no);
    expect(after._source).toEqual(before._source);
    expect(after._source).toMatchObject({ confirmed_at: first.confirmed_at, ocr_semantic: text });
    expect(await embedded(id)).toEqual(chunksBefore);
  }, 60_000);

  it("turns concurrent confirms of the same text into one write: the losers see the winner's confirmation", async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);
    await updateList(id, { status: 'done', ocr_markdown: '- a drum' });

    const results = await Promise.all(Array.from({ length: 4 }, () => confirmList(id, '- a drum')));

    expect(results.filter((r) => r.kind === 'confirmed')).toHaveLength(1);
    // No loser may report a conflict: nothing was edited, so every loser should see the winner's time.
    const winner = results.find((r) => r.kind === 'confirmed') as { confirmed_at: string };
    for (const r of results) expect(r).toMatchObject({ confirmed_at: winner.confirmed_at });
    expect(await embedded(id)).toEqual({ text: '- a drum', end: '- a drum'.length });
  }, 60_000);

  it('never leaves an embedding that does not match the transcript when an edit races several confirms', async () => {
    const id = await createList({ child_name: 'Integration', source: 'upload' }, photo);
    created.push(id);
    await updateList(id, { status: 'done', ocr_markdown: '- a drum' });

    // Race an edit against many concurrent confirms: whichever way it falls, the stored embedding must never be
    // for text other than the stored transcript.
    const [, ...results] = await Promise.all([
      saveTranscript(id, '- a trumpet'),
      ...Array.from({ length: 4 }, () => confirmList(id, '- a drum')),
    ]);
    for (const r of results) expect(['confirmed', 'already_confirmed', 'conflict', 'changed']).toContain(r.kind);

    const doc = (await stored(id))._source as { ocr_markdown: string; confirmed_at?: string | null };
    if (doc.confirmed_at) {
      expect(await embedded(id)).toEqual({ text: doc.ocr_markdown, end: doc.ocr_markdown.length });
    } else {
      expect(await semanticHits(id, 'trumpet')).toEqual([]);
      expect(await semanticHits(id, 'drum')).toEqual([]);
      expect((await stored(id))._source).not.toHaveProperty('ocr_semantic');
    }
  }, 120_000);
});
