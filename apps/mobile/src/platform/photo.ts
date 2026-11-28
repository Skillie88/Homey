import { stripJpegMetadata } from '@homey/core';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

/** The website's photo bucket takes files up to 1.5 MB (0008_sites.sql). */
export const MAX_PHOTO_BYTES = 1_572_864;

export type PickedPhoto = { jpeg: Uint8Array; width: number; height: number } | 'too_big' | 'not_a_photo';

/**
 * Let the owner choose one photo for the website, ready to upload: a JPEG without the place it was
 * taken. On the phone the picker of SDK 58 can compress (`quality`) but not make a photo smaller in
 * pixels, so a photo keeps its size and is compressed enough to stay under the bucket's limit.
 * Android writes PNG, WebP and GIF back in their own format: those are refused, not sent as JPEG.
 * Null when the owner cancelled.
 */
export async function pickSitePhoto(): Promise<PickedPhoto | null> {
  // The system photo picker: no permission needed (app.config: photosPermission false).
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.4, exif: false });
  const asset = result.canceled ? null : result.assets?.[0];
  if (!asset) return null;
  const bytes = await new File(asset.uri).bytes();
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 'not_a_photo';
  // The picker copies the original's Exif (GPS included) into the compressed file; the rotation is already applied to the pixels.
  const jpeg = stripJpegMetadata(bytes);
  if (jpeg.length > MAX_PHOTO_BYTES) return 'too_big';
  return { jpeg, width: asset.width, height: asset.height };
}
