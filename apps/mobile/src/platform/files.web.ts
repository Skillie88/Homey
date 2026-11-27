function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export async function shareBytes(bytes: Uint8Array, filename: string, mimeType: string): Promise<void> {
  download(new Blob([bytes as BlobPart], { type: mimeType }), filename);
}

export async function shareText(text: string, filename: string, mimeType = 'text/plain'): Promise<void> {
  download(new Blob([text], { type: mimeType }), filename);
}

export async function shareHtmlAsPdf(html: string, _filename: string): Promise<void> {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(html);
  w.document.close();
}

export async function printHtml(html: string): Promise<void> {
  await shareHtmlAsPdf(html, 'print');
}

export function pickFileBytes(): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
