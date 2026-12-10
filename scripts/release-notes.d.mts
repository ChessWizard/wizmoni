export declare const CHANGELOGS: { en: string; tr: string };
export declare function releaseNotes(text: string, version: string): string | null;
export declare function notesFor(version: string, language?: 'en' | 'tr'): string | null;
