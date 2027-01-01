import type { SubjectKind } from './setup';

export interface StudioPlace {
  version?: string | null;
  subject?: { kind: SubjectKind; id: string } | null;
  setup?: string | null;
  /** What the code is taken for, when somebody comes with that in mind. */
  technology?: string | null;
}

/** The query that keeps what is chosen while somebody goes from page to page. */
export function sdkQuery({ version, subject, setup, technology }: StudioPlace): string {
  const query = new URLSearchParams();
  if (version) query.set('v', version);
  if (subject) query.set(subject.kind, subject.id);
  if (setup) query.set('setup', setup);
  if (technology) query.set('for', technology);
  const text = query.toString();
  return text ? `?${text}` : '';
}

export const studioHref = (product: string, part: string, place: StudioPlace = {}): string => `/sdk/${encodeURIComponent(product)}/${encodeURIComponent(part)}${sdkQuery(place)}`;
export const sectionHref = (product: string, place: StudioPlace = {}): string => `/sdk/${encodeURIComponent(product)}${sdkQuery(place)}`;
export const sdkHref = (page: '' | 'versions' = '', place: StudioPlace = {}): string => `/sdk${page && `/${page}`}${sdkQuery(place)}`;
