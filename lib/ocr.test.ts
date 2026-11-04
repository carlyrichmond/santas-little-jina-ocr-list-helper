import { describe, expect, it } from 'vitest';
import { buildOcrBody, createSseParser, extractDelta } from './ocr';

describe('createSseParser', () => {
  it('emits complete events and carries partial ones over', () => {
    const parse = createSseParser();
    expect(parse('data: {"content":"Dear ')).toEqual([]);
    expect(parse('Santa"}\n\ndata: [DONE]\n\n')).toEqual(['{"content":"Dear Santa"}', '[DONE]']);
  });
});

describe('extractDelta', () => {
  it('reads known shapes and ignores DONE', () => {
    expect(extractDelta('{"choices":[{"delta":{"content":"hi"}}]}')).toBe('hi');
    expect(extractDelta('{"content":"yo"}')).toBe('yo');
    expect(extractDelta('[DONE]')).toBe('');
  });
});

describe('buildOcrBody', () => {
  it('sends the image as base64', () => {
    expect(buildOcrBody({ base64: 'AAAA', contentType: 'image/jpeg' })).toEqual({
      input: { type: 'image', base64: 'AAAA' },
    });
  });
});
