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

/**
 * The browser cannot make a PDF file by itself: the page opens in a new tab, with a button (the
 * label comes from the caller, in the app's language) that prints it or saves it as a PDF.
 */
export async function shareHtmlAsPdf(html: string, _filename: string, printLabel?: string): Promise<void> {
  const w = window.open('', '_blank');
  if (!w) return;
  const bar = printLabel
    ? `<p class="no-print" style="margin:0 0 16px"><button onclick="window.print()" style="font-size:16px;padding:10px 18px">${printLabel.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</button></p><style>@media print{.no-print{display:none}}</style>`
    : '';
  w.document.write(bar ? html.replace(/<body[^>]*>/i, (m) => m + bar) : html);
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

/** In the browser the link goes straight to the clipboard; where that is not allowed, the browser's share sheet. */
export async function shareLink(url: string): Promise<'shared' | 'copied' | 'failed'> {
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    try {
      await navigator.share({ url });
      return 'shared';
    } catch {
      return 'failed';
    }
  }
}
