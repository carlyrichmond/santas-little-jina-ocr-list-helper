import { describe, expect, it } from 'vitest';
import { fitWithin } from './image';

describe('Image fits within max edge (in pixels)', () => {
  it('scales the long edge down to the max', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1536, height: 2048 });
  });

  it('never scales up', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('leaves an image of exactly the max edge unchanged', () => {
    expect(fitWithin(2048, 1000)).toEqual({ width: 2048, height: 1000 });
    expect(fitWithin(1000, 2048)).toEqual({ width: 1000, height: 2048 });
  });

  it('shrinks the long edge of an image one pixel over the max', () => {
    expect(fitWithin(2049, 1000)).toEqual({ width: 2048, height: 1000 });
  });

  it('scales a square image on both edges', () => {
    expect(fitWithin(4096, 4096)).toEqual({ width: 2048, height: 2048 });
  });

  it('respects a custom max', () => {
    expect(fitWithin(400, 200, 100)).toEqual({ width: 100, height: 50 });
  });

  it('keeps the aspect ratio of a panorama', () => {
    expect(fitWithin(8000, 1000)).toEqual({ width: 2048, height: 256 });
  });

  it('returns 0x0 for an empty image rather than throwing', () => {
    expect(fitWithin(0, 0)).toEqual({ width: 0, height: 0 });
  });
});
