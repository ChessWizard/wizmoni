export const HELP_TEXT_STATUSES = ['missing', 'draft', 'published', 'outdated'] as const;
export type HelpTextStatus = (typeof HELP_TEXT_STATUSES)[number];

function cyrb53(text: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function sourceHash(parts: readonly (string | null | undefined | readonly string[])[]): string {
  return cyrb53(JSON.stringify(parts.map((part) => (Array.isArray(part) ? [...part] : (part ?? '')))));
}

export function pageSourceHash(page: { title: string; summary: string | null; body: string; tags: readonly string[] }): string {
  return sourceHash([page.title, page.summary, page.body, page.tags]);
}

export function textSourceHash(text: { title: string; description: string | null }, labels: readonly string[] = []): string {
  return sourceHash([text.title, text.description, labels]);
}

export function translationStatus(input: { exists: boolean; empty: boolean; live: boolean; sourceHash: string | null; currentHash: string }): HelpTextStatus {
  if (!input.exists || input.empty) return 'missing';
  if (input.sourceHash && input.sourceHash !== input.currentHash) return 'outdated';
  return input.live ? 'published' : 'draft';
}

export function textStatus(text: { title: string; source?: string } | undefined, currentHash: string): HelpTextStatus {
  if (!text?.title.trim()) return 'missing';
  if (text.source && text.source !== currentHash) return 'outdated';
  return 'published';
}

export async function runLimited<T, R>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<R>, onDone?: (result: R, item: T, index: number) => void): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const result = await run(items[index], index);
      results[index] = result;
      onDone?.(result, items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
