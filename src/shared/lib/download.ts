/** Starts a download of an address, as a click on a link would. */
export function downloadUrl(href: string, name = ''): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

export function downloadBlob(name: string, blob: Blob): void {
  const href = URL.createObjectURL(blob);
  downloadUrl(href, name);
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

export function downloadText(name: string, text: string, type = 'text/plain;charset=utf-8'): void {
  downloadBlob(name, new Blob([text], { type }));
}

function nameIn(header: string | null): string | null {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '')?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return null;
    }
  }
  return /filename="([^"]+)"/i.exec(header ?? '')?.[1] ?? null;
}

/** Fetches a file that is made on request and hands it over; it throws when there is none, so a failure can be shown. */
export async function downloadMade(href: string, name: string): Promise<void> {
  const response = await fetch(href);
  if (!response.ok) throw new Error(String(response.status));
  const file = await response.blob();
  downloadBlob(nameIn(response.headers.get('content-disposition')) ?? name, file);
}
