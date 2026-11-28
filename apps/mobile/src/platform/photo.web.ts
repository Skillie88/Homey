import * as ImagePicker from 'expo-image-picker';

/** The website's photo bucket takes files up to 1.5 MB (0008_sites.sql). */
export const MAX_PHOTO_BYTES = 1_572_864;
/** Longest side of a website photo, in pixels. */
const LONG_SIDE = 1600;

export type PickedPhoto = { jpeg: Uint8Array; width: number; height: number } | 'too_big' | 'not_a_photo';

/**
 * Let the owner choose one photo for the website, ready to upload. In the browser it is drawn onto
 * a canvas at most 1600 px on its long side and saved as JPEG, which also leaves out everything
 * the original file said about where and when it was taken. Null when the owner cancelled.
 */
export async function pickSitePhoto(): Promise<PickedPhoto | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
  const asset = result.canceled ? null : result.assets?.[0];
  if (!asset) return null;
  let bitmap: ImageBitmap;
  try {
    const source = asset.file ?? (await (await fetch(asset.uri)).blob());
    bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
  } catch {
    return 'not_a_photo';
  }
  const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return 'not_a_photo';
  // A transparent picture gets a white background instead of black.
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, width, height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  for (const quality of [0.85, 0.75, 0.6, 0.45]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) return 'not_a_photo';
    if (blob.size <= MAX_PHOTO_BYTES) return { jpeg: new Uint8Array(await blob.arrayBuffer()), width, height };
  }
  return 'too_big';
}
