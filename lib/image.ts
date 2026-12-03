// Max image size (pixels)
export const MAX_EDGE = 2048;

/** Scales (w, h) down so the longest edge is at most `max`, never up. */
export function fitWithin(width: number, height: number, max = MAX_EDGE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export interface PreparedImage {
  base64: string;
  contentType: 'image/jpeg';
  previewUrl: string;
}

/** Utility to show image preview in the browser
 * Note- browser only: applies EXIF rotation, resizes to <=2048px and re-encodes as JPEG. */
export async function prepareImage(blob: Blob): Promise<PreparedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error("Couldn't read that image. Try a JPEG or PNG.");
  }

  // The bitmap holds the decoded pixels (tens of MB for a phone photo), so it is released even if drawing throws.
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    return { base64: dataUrl.split(',')[1], contentType: 'image/jpeg', previewUrl: dataUrl };
  } finally {
    bitmap.close();
  }
}
