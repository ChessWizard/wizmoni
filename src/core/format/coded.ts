export type CodedParams = Record<string, string | number>;

export interface Coded {
  key: string;
  params: CodedParams;
}

const SHAPE = /^([a-z][\w-]*(?:\.[\w-]+)*)(?:\s+(\{.*\}))?$/is;

export function coded(key: string, params: CodedParams = {}): string {
  return Object.keys(params).length ? `${key} ${JSON.stringify(params)}` : key;
}

/** The same text as a parameter of another one, where a key on its own would be shown as it is. */
export function codedParam(key: string, params: CodedParams = {}): string {
  return Object.keys(params).length ? coded(key, params) : `msg:${key}`;
}

export function readCoded(text: string): Coded | null {
  const match = SHAPE.exec(text.trim());
  if (!match) return null;
  if (!match[2]) return { key: match[1], params: {} };
  try {
    const params: CodedParams = {};
    for (const [name, value] of Object.entries(JSON.parse(match[2]) as Record<string, unknown>)) if (typeof value === 'string' || typeof value === 'number') params[name] = value;
    return { key: match[1], params };
  } catch {
    return null;
  }
}
