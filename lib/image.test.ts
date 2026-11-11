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
});
