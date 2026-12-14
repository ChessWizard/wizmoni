export type AttrValue = string | number | boolean | null | AttrValue[] | { [key: string]: AttrValue };

export interface SpanEvent {
  atUs: number;
  name: string;
  attributes: Record<string, AttrValue>;
}

export interface SpanRecord {
  traceId: string;
  spanId: string;
  parentId: string | null;
  service: string;
  name: string;
  kind: number;
  startUs: number;
  durationUs: number;
  status: number;
  statusMessage: string;
  attributes: Record<string, AttrValue>;
  resource: Record<string, AttrValue>;
  events: SpanEvent[];
  scope: string;
}

export const SPAN_KINDS = ['unspecified', 'internal', 'server', 'client', 'producer', 'consumer'] as const;
export const STATUS_ERROR = 2;
const MAX_ATTRS = 128;
const MAX_EVENTS = 64;
const MAX_TEXT = 4096;
const EMPTY = new Uint8Array(0);
const decoder = new TextDecoder();

interface Field {
  no: number;
  wire: number;
  big: bigint;
  bytes: Uint8Array;
}

function each(buffer: Uint8Array, visit: (field: Field) => void): void {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let pos = 0;
  const varint = (): bigint => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (pos >= buffer.length) throw new Error('truncated varint');
      const byte = buffer[pos];
      pos += 1;
      result |= BigInt(byte & 0x7f) << shift;
      if (!(byte & 0x80)) return result;
      shift += 7n;
      if (shift > 63n) throw new Error('varint too long');
    }
  };
  while (pos < buffer.length) {
    const key = Number(varint());
    const no = key >>> 3;
    const wire = key & 7;
    if (wire === 0) {
      visit({ no, wire, big: varint(), bytes: EMPTY });
    } else if (wire === 1) {
      if (pos + 8 > buffer.length) throw new Error('truncated fixed64');
      const bytes = buffer.subarray(pos, pos + 8);
      const big = view.getBigUint64(pos, true);
      pos += 8;
      visit({ no, wire, big, bytes });
    } else if (wire === 2) {
      const length = Number(varint());
      if (length < 0 || pos + length > buffer.length) throw new Error('truncated field');
      const bytes = buffer.subarray(pos, pos + length);
      pos += length;
      visit({ no, wire, big: 0n, bytes });
    } else if (wire === 5) {
      if (pos + 4 > buffer.length) throw new Error('truncated fixed32');
      const bytes = buffer.subarray(pos, pos + 4);
      const big = BigInt(view.getUint32(pos, true));
      pos += 4;
      visit({ no, wire, big, bytes });
    } else {
      throw new Error(`unsupported wire type ${wire}`);
    }
  }
}

function text(bytes: Uint8Array): string {
  const value = decoder.decode(bytes);
  return value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) : value;
}

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes.subarray(0, 3072)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function anyValue(buffer: Uint8Array, depth: number): AttrValue {
  let value: AttrValue = null;
  each(buffer, (field) => {
    if (field.no === 1 && field.wire === 2) value = text(field.bytes);
    else if (field.no === 2 && field.wire === 0) value = field.big !== 0n;
    else if (field.no === 3 && field.wire === 0) value = Number(BigInt.asIntN(64, field.big));
    else if (field.no === 4 && field.wire === 1) value = new DataView(field.bytes.buffer, field.bytes.byteOffset, 8).getFloat64(0, true);
    else if (field.no === 5 && field.wire === 2) {
      const items: AttrValue[] = [];
      if (depth < 4) each(field.bytes, (item) => {
        if (item.no === 1 && item.wire === 2 && items.length < MAX_ATTRS) items.push(anyValue(item.bytes, depth + 1));
      });
      value = items;
    } else if (field.no === 6 && field.wire === 2) {
      const map: Record<string, AttrValue> = {};
      if (depth < 4) each(field.bytes, (item) => {
        if (item.no === 1 && item.wire === 2) keyValue(item.bytes, map, depth + 1);
      });
      value = map;
    } else if (field.no === 7 && field.wire === 2) value = toBase64(field.bytes);
  });
  return value;
}

function keyValue(buffer: Uint8Array, into: Record<string, AttrValue>, depth: number): void {
  if (Object.keys(into).length >= MAX_ATTRS) return;
  let key = '';
  let value: AttrValue = null;
  each(buffer, (field) => {
    if (field.no === 1 && field.wire === 2) key = text(field.bytes);
    else if (field.no === 2 && field.wire === 2) value = anyValue(field.bytes, depth);
  });
  if (key) into[key] = value;
}

function attributesOf(buffer: Uint8Array, field: number): Record<string, AttrValue> {
  const out: Record<string, AttrValue> = {};
  each(buffer, (item) => {
    if (item.no === field && item.wire === 2) keyValue(item.bytes, out, 0);
  });
  return out;
}

function nanosToMicros(value: bigint): number {
  return Number(value / 1000n);
}

function decodeSpan(buffer: Uint8Array, resource: Record<string, AttrValue>, scope: string): SpanRecord | null {
  let traceId = '';
  let spanId = '';
  let parentId: string | null = null;
  let name = '';
  let kind = 0;
  let start = 0n;
  let end = 0n;
  let status = 0;
  let statusMessage = '';
  const attributes: Record<string, AttrValue> = {};
  const events: SpanEvent[] = [];
  each(buffer, (field) => {
    if (field.no === 1 && field.wire === 2) traceId = hex(field.bytes);
    else if (field.no === 2 && field.wire === 2) spanId = hex(field.bytes);
    else if (field.no === 4 && field.wire === 2) parentId = field.bytes.length ? hex(field.bytes) : null;
    else if (field.no === 5 && field.wire === 2) name = text(field.bytes);
    else if (field.no === 6 && field.wire === 0) kind = Number(field.big);
    else if (field.no === 7 && field.wire === 1) start = field.big;
    else if (field.no === 8 && field.wire === 1) end = field.big;
    else if (field.no === 9 && field.wire === 2) keyValue(field.bytes, attributes, 0);
    else if (field.no === 11 && field.wire === 2 && events.length < MAX_EVENTS) {
      let at = 0n;
      let eventName = '';
      const eventAttributes: Record<string, AttrValue> = {};
      each(field.bytes, (item) => {
        if (item.no === 1 && item.wire === 1) at = item.big;
        else if (item.no === 2 && item.wire === 2) eventName = text(item.bytes);
        else if (item.no === 3 && item.wire === 2) keyValue(item.bytes, eventAttributes, 0);
      });
      events.push({ atUs: nanosToMicros(at), name: eventName, attributes: eventAttributes });
    } else if (field.no === 15 && field.wire === 2) {
      each(field.bytes, (item) => {
        if (item.no === 2 && item.wire === 2) statusMessage = text(item.bytes);
        else if (item.no === 3 && item.wire === 0) status = Number(item.big);
      });
    }
  });
  if (!/^[0-9a-f]{32}$/.test(traceId) || !/^[0-9a-f]{16}$/.test(spanId) || /^0+$/.test(traceId)) return null;
  const startUs = nanosToMicros(start);
  const endUs = nanosToMicros(end);
  return {
    traceId,
    spanId,
    parentId,
    service: serviceOf(resource),
    name: name || '(unnamed)',
    kind: kind >= 0 && kind < SPAN_KINDS.length ? kind : 0,
    startUs,
    durationUs: Math.max(0, endUs - startUs),
    status: status === 1 || status === 2 ? status : 0,
    statusMessage,
    attributes,
    resource,
    events,
    scope,
  };
}

export function serviceOf(resource: Record<string, AttrValue>): string {
  const name = resource['service.name'];
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 200) : 'unknown_service';
}

export function decodeProtobuf(buffer: Uint8Array): SpanRecord[] {
  const spans: SpanRecord[] = [];
  each(buffer, (resourceSpans) => {
    if (resourceSpans.no !== 1 || resourceSpans.wire !== 2) return;
    let resource: Record<string, AttrValue> = {};
    const scopes: Uint8Array[] = [];
    each(resourceSpans.bytes, (field) => {
      if (field.no === 1 && field.wire === 2) resource = attributesOf(field.bytes, 1);
      else if (field.no === 2 && field.wire === 2) scopes.push(field.bytes);
    });
    for (const scopeSpans of scopes) {
      let scope = '';
      const raw: Uint8Array[] = [];
      each(scopeSpans, (field) => {
        if (field.no === 1 && field.wire === 2) {
          each(field.bytes, (item) => {
            if (item.no === 1 && item.wire === 2) scope = text(item.bytes);
          });
        } else if (field.no === 2 && field.wire === 2) raw.push(field.bytes);
      });
      for (const bytes of raw) {
        const span = decodeSpan(bytes, resource, scope);
        if (span) spans.push(span);
      }
    }
  });
  return spans;
}

type Json = Record<string, unknown>;

function jsonValue(value: unknown, depth = 0): AttrValue {
  if (!value || typeof value !== 'object') return null;
  const item = value as Json;
  if ('stringValue' in item) return String(item.stringValue ?? '').slice(0, MAX_TEXT);
  if ('boolValue' in item) return Boolean(item.boolValue);
  if ('intValue' in item) return Number(item.intValue);
  if ('doubleValue' in item) return Number(item.doubleValue);
  if ('bytesValue' in item) return String(item.bytesValue ?? '');
  if ('arrayValue' in item && depth < 4) {
    const values = ((item.arrayValue as Json | undefined)?.values ?? []) as unknown[];
    return values.slice(0, MAX_ATTRS).map((entry) => jsonValue(entry, depth + 1));
  }
  if ('kvlistValue' in item && depth < 4) {
    return jsonAttributes(((item.kvlistValue as Json | undefined)?.values ?? []) as unknown[], depth + 1);
  }
  return null;
}

function jsonAttributes(list: unknown, depth = 0): Record<string, AttrValue> {
  const out: Record<string, AttrValue> = {};
  if (!Array.isArray(list)) return out;
  for (const entry of list.slice(0, MAX_ATTRS)) {
    const key = (entry as Json | null)?.key;
    if (typeof key === 'string' && key) out[key] = jsonValue((entry as Json).value, depth);
  }
  return out;
}

function jsonId(value: unknown, length: number): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (new RegExp(`^[0-9a-fA-F]{${length}}$`).test(value)) return value.toLowerCase();
  try {
    const binary = atob(value);
    if (binary.length * 2 !== length) return null;
    let out = '';
    for (let index = 0; index < binary.length; index += 1) out += binary.charCodeAt(index).toString(16).padStart(2, '0');
    return out;
  } catch {
    return null;
  }
}

function jsonMicros(value: unknown): number {
  if (typeof value === 'number') return Math.floor(value / 1000);
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(BigInt(value) / 1000n);
  return 0;
}

function jsonEnum(value: unknown, names: readonly string[], prefix: string): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const index = names.findIndex((name) => `${prefix}${name}`.toUpperCase() === value.toUpperCase());
    return index >= 0 ? index : 0;
  }
  return 0;
}

export function decodeJson(body: unknown): SpanRecord[] {
  const spans: SpanRecord[] = [];
  const resourceSpans = ((body as Json | null)?.resourceSpans ?? []) as unknown[];
  if (!Array.isArray(resourceSpans)) return spans;
  for (const group of resourceSpans) {
    const resource = jsonAttributes(((group as Json)?.resource as Json | undefined)?.attributes);
    const scopes = (((group as Json)?.scopeSpans ?? (group as Json)?.instrumentationLibrarySpans ?? []) as unknown[]) || [];
    for (const scopeGroup of Array.isArray(scopes) ? scopes : []) {
      const scopeInfo = ((scopeGroup as Json)?.scope ?? (scopeGroup as Json)?.instrumentationLibrary) as Json | undefined;
      const scope = typeof scopeInfo?.name === 'string' ? scopeInfo.name : '';
      for (const raw of (((scopeGroup as Json)?.spans ?? []) as unknown[]) || []) {
        const span = raw as Json;
        const traceId = jsonId(span.traceId, 32);
        const spanId = jsonId(span.spanId, 16);
        if (!traceId || !spanId || /^0+$/.test(traceId)) continue;
        const startUs = jsonMicros(span.startTimeUnixNano);
        const endUs = jsonMicros(span.endTimeUnixNano);
        const status = (span.status ?? {}) as Json;
        const code = jsonEnum(status.code, ['UNSET', 'OK', 'ERROR'], 'STATUS_CODE_');
        const events = (Array.isArray(span.events) ? span.events : []).slice(0, MAX_EVENTS).map((event) => ({
          atUs: jsonMicros((event as Json).timeUnixNano),
          name: String((event as Json).name ?? ''),
          attributes: jsonAttributes((event as Json).attributes),
        }));
        spans.push({
          traceId,
          spanId,
          parentId: jsonId(span.parentSpanId, 16),
          service: serviceOf(resource),
          name: String(span.name ?? '') || '(unnamed)',
          kind: Math.min(SPAN_KINDS.length - 1, Math.max(0, jsonEnum(span.kind, SPAN_KINDS.map((kind) => kind.toUpperCase()), 'SPAN_KIND_'))),
          startUs,
          durationUs: Math.max(0, endUs - startUs),
          status: code === 1 || code === 2 ? code : 0,
          statusMessage: String(status.message ?? ''),
          attributes: jsonAttributes(span.attributes),
          resource,
          events,
          scope,
        });
      }
    }
  }
  return spans;
}
