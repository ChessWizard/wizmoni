import type { SdkManifest, SdkPart, SdkWords } from './manifest';

export const DIFFERENCE_KINDS = ['part', 'option', 'token', 'preset', 'language', 'text', 'design', 'operation', 'field', 'event', 'method', 'slot', 'css', 'attribute'] as const;
export type DifferenceKind = (typeof DIFFERENCE_KINDS)[number];

export interface Difference {
  change: 'added' | 'removed' | 'changed';
  kind: DifferenceKind;
  /** The part it belongs to, by its id. */
  part: string;
  name: string;
  label: SdkWords | null;
  /** What it was and what it is, where one line says it. */
  from?: string;
  to?: string;
}

interface Row {
  kind: DifferenceKind;
  name: string;
  label: SdkWords | null;
  /** What makes it another one for code that uses it. */
  says: string;
}

const list = (values: readonly string[]) => values.join(', ');
const plain = (value: unknown) => (value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value));

function rowsOf(part: SdkPart): Row[] {
  if (part.kind === 'server') {
    return part.operations.flatMap(({ id, call, label, gives, effect, scopes, fields }): Row[] => [
      { kind: 'operation', name: call, label, says: list([gives, effect, ...scopes]) },
      ...fields.map((field): Row => ({ kind: 'field', name: `${id}(${field.name})`, label: field.label, says: list([field.kind, ...(field.required ? ['required'] : []), ...(field.choices?.map((choice) => choice.value) ?? [])]) })),
    ]);
  }
  const named = (kind: DifferenceKind, rows: readonly { name: string; about: SdkWords; type?: string }[]): Row[] => rows.map(({ name, about, type = '' }) => ({ kind, name, label: about, says: type }));
  if (part.kind === 'headless') return [...part.faces.map(({ id, name, files }): Row => ({ kind: 'design', name: id, label: name, says: `${files.code.length}/${files.react.length}/${files.css.length}` })), ...named('attribute', part.state), ...named('method', part.methods), ...named('event', part.events)];
  const english = part.texts.languages[0]?.texts ?? {};
  return [
    ...part.options.map(({ name, label, kind, fallback, choices = [] }): Row => ({ kind: 'option', name, label, says: [kind, plain(fallback), list(choices.map((choice) => choice.value))].filter(Boolean).join(' · ') })),
    ...part.theme.tokens.map(({ name, label, fallback }): Row => ({ kind: 'token', name, label, says: fallback })),
    ...part.theme.presets.map(({ value, label, shape, light, dark }): Row => ({ kind: 'preset', name: value, label, says: JSON.stringify([shape, light, dark]) })),
    ...part.texts.languages.map(({ code, name }): Row => ({ kind: 'language', name: code, label: { en: name }, says: '' })),
    ...Object.entries(english).map(([name, text]): Row => ({ kind: 'text', name, label: { en: text }, says: text })),
    ...named('event', part.events),
    ...named('method', part.methods),
    ...named('slot', part.slots),
    ...named('attribute', part.triggers),
    ...part.cssParts.flatMap(({ group, names }) => names.map((name): Row => ({ kind: 'css', name, label: group, says: '' }))),
  ];
}

const UNSAID: readonly DifferenceKind[] = ['preset', 'design'];

/** What another version adds, takes away and changes, as far as a page or a server would notice. */
export function compareManifests(before: SdkManifest, after: SdkManifest): Difference[] {
  const partsOf = (manifest: SdkManifest) => new Map(manifest.products.flatMap((product) => product.parts.map((part) => [`${product.id}/${part.id}`, part] as const)));
  const [left, right] = [partsOf(before), partsOf(after)];
  const found: Difference[] = [];
  for (const [key, part] of right) if (!left.has(key)) found.push({ change: 'added', kind: 'part', part: part.id, name: part.id, label: part.name });
  for (const [key, part] of left) {
    const next = right.get(key);
    if (!next) {
      found.push({ change: 'removed', kind: 'part', part: part.id, name: part.id, label: part.name });
      continue;
    }
    const keyed = (rows: Row[]) => new Map(rows.map((row) => [`${row.kind}:${row.name}`, row]));
    const [was, is] = [keyed(rowsOf(part)), keyed(rowsOf(next))];
    for (const [name, row] of is) if (!was.has(name)) found.push({ change: 'added', kind: row.kind, part: part.id, name: row.name, label: row.label });
    for (const [name, row] of was) {
      const now = is.get(name);
      if (!now) found.push({ change: 'removed', kind: row.kind, part: part.id, name: row.name, label: row.label });
      else if (now.says !== row.says) found.push({ change: 'changed', kind: row.kind, part: part.id, name: row.name, label: now.label, ...(UNSAID.includes(row.kind) ? {} : { from: row.says, to: now.says }) });
    }
  }
  return found;
}

/** Whether something was taken away that a page or a server may rely on. */
export const breaks = (rows: readonly Difference[]): Difference[] => rows.filter((row) => row.change === 'removed' && row.kind !== 'text' && row.kind !== 'design');
