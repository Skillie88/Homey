import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Share } from 'react-native';

/** Write bytes to the cache folder and open the Android share sheet (WhatsApp, Drive, e-mail …). */
export async function shareBytes(bytes: Uint8Array, filename: string, mimeType: string): Promise<void> {
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create();
  await file.write(bytes);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
}

export async function shareText(text: string, filename: string, mimeType = 'text/plain'): Promise<void> {
  await shareBytes(new TextEncoder().encode(text), filename, mimeType);
}

/** Render HTML to a PDF and share it. */
export async function shareHtmlAsPdf(html: string, filename: string, _printLabel?: string): Promise<void> {
  const { uri } = await Print.printToFileAsync({ html });
  const target = new File(Paths.cache, filename);
  if (target.exists) target.delete();
  new File(uri).copySync(target);
  await Sharing.shareAsync(target.uri, { mimeType: 'application/pdf', dialogTitle: filename, UTI: 'com.adobe.pdf' });
}

export async function printHtml(html: string): Promise<void> {
  await Print.printAsync({ html });
}

/** Let the user pick a file (backup restore) and return its bytes; null when cancelled. */
export async function pickFileBytes(): Promise<{ name: string; bytes: Uint8Array } | null> {
  try {
    const picked = await File.pickFileAsync({});
    if (picked.canceled || !picked.result) return null;
    return { name: picked.result.name, bytes: await picked.result.bytes() };
  } catch {
    return null;
  }
}

/**
 * Hand a link to the owner: the Android share sheet, which offers "Copy" next to WhatsApp, e-mail …
 * (the app has no clipboard module of its own). Resolves to what happened, for the message after it.
 */
export async function shareLink(url: string): Promise<'shared' | 'copied' | 'failed'> {
  try {
    await Share.share({ message: url });
    return 'shared';
  } catch {
    return 'failed';
  }
}
