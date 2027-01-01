'use client';

import { useCallback } from 'react';
import type { ColumnUnit } from '@/core/explorer/catalog';
import { useFormat } from '@/shared/lib/format';

export function useCell() {
  const format = useFormat();
  return useCallback(
    (value: unknown, unit: ColumnUnit | undefined): { text: string; mono: boolean } => {
      if (value === null || value === undefined || value === '') return { text: '—', mono: false };
      if (typeof value === 'object') return { text: JSON.stringify(value), mono: true };
      const number = typeof value === 'number' ? value : Number(value);
      switch (unit) {
        case 'bytes':
          return { text: Number.isFinite(number) ? format.bytes(number) : String(value), mono: true };
        case 'number':
          return { text: Number.isFinite(number) ? format.number(number, Number.isInteger(number) ? 0 : 2) : String(value), mono: true };
        case 'ms':
          return { text: Number.isFinite(number) ? `${format.number(number, number < 10 ? 2 : 0)} ms` : String(value), mono: true };
        case 'us':
          return { text: Number.isFinite(number) ? (number >= 1000 ? `${format.number(number / 1000, 1)} ms` : `${format.number(number, 0)} µs`) : String(value), mono: true };
        case 'seconds':
          return { text: Number.isFinite(number) ? format.duration(number) : String(value), mono: true };
        case 'percent':
          return { text: Number.isFinite(number) ? format.percent(number / 100, 1) : String(value), mono: true };
        case 'time': {
          if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { text: format.day(Date.parse(value)), mono: false };
          const at = typeof value === 'number' ? value : Date.parse(String(value).includes('T') || String(value).endsWith('Z') ? String(value) : `${String(value).replace(' ', 'T')}Z`);
          return { text: Number.isFinite(at) && at > 0 ? format.dateTime(at) : String(value), mono: false };
        }
        case 'bool':
          return { text: value === true || value === 1 || value === '1' || value === 'true' ? '✓' : '✗', mono: false };
        case 'code':
          return { text: String(value), mono: true };
        default:
          return { text: String(value), mono: false };
      }
    },
    [format],
  );
}
