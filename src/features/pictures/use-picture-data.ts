'use client';

import { useEffect, useState } from 'react';
import { shownAddress } from './picture-shown';

const loaded = new Map<string, Promise<string | null>>();

const asData = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('picture'));
    reader.readAsDataURL(blob);
  });

function dataOf(ref: string): Promise<string | null> {
  const known = loaded.get(ref);
  if (known) return known;
  const coming = fetch(shownAddress(ref))
    .then(async (response) => (response.ok ? asData(await response.blob()) : null))
    .catch(() => null);
  loaded.set(ref, coming);
  void coming.then((data) => data ?? loaded.delete(ref));
  return coming;
}

export function usePictureData(refs: readonly string[]): ReadonlyMap<string, string> {
  const [data, setData] = useState<ReadonlyMap<string, string>>(new Map());
  const wanted = refs.join(' ');
  useEffect(() => {
    let isLive = true;
    for (const ref of wanted.split(' ').filter(Boolean)) {
      void dataOf(ref).then((address) => {
        if (isLive && address) setData((before) => (before.has(ref) ? before : new Map(before).set(ref, address)));
      });
    }
    return () => {
      isLive = false;
    };
  }, [wanted]);
  return data;
}
