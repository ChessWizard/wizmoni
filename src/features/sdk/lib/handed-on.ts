const KEY = 'wizmoni-sdk:asked';

/** A request written on the overview, on its way to the studio that takes care of it. It stays in this tab and never stands in an address. */
export function handOn(part: string, prompt: string): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([part, prompt]));
  } catch {
    return;
  }
}

export function handedOn(part: string): string | null {
  try {
    const row: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return Array.isArray(row) && row[0] === part && typeof row[1] === 'string' ? row[1] : null;
  } catch {
    return null;
  }
}

export function takenOver(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    return;
  }
}
