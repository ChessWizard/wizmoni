const TURKISH: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', İ: 'i' };

/** A project's address: lowercase ASCII words joined by hyphens. */
export function slugify(name: string): string {
  return name
    .replace(/[çğıöşüİ]/gi, (letter) => TURKISH[letter] ?? TURKISH[letter.toLowerCase()] ?? letter)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function isSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}
