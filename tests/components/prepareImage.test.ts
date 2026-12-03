// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareImage } from '@/lib/image';

afterEach(() => vi.unstubAllGlobals());

describe('prepareImage', () => {
  it('rejects with a friendly message when the browser cannot decode the file', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('decode failed')));
    await expect(prepareImage(new Blob(['nope']))).rejects.toThrow("Couldn't read that image");
  });

  it('applies EXIF orientation, downsizes to 2048px and re-encodes as JPEG', async () => {
    const close = vi.fn();
    const createImageBitmap = vi.fn().mockResolvedValue({ width: 4000, height: 3000, close });
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
    const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,QUJD');

    const result = await prepareImage(new Blob(['x']));

    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(Blob), { imageOrientation: 'from-image' });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2048, 1536);
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.9);
    expect(close).toHaveBeenCalled();
    expect(result).toEqual({
      base64: 'QUJD',
      contentType: 'image/jpeg',
      previewUrl: 'data:image/jpeg;base64,QUJD',
    });
  });

  it('releases the decoded bitmap even when drawing or encoding fails, and passes the failure on', async () => {
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 100, height: 100, close }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(() => {
        throw new Error('out of memory');
      }),
    } as never);

    await expect(prepareImage(new Blob(['x']))).rejects.toThrow('out of memory');
    expect(close).toHaveBeenCalledTimes(1);
  });
});
