'use client';

import type { ClipboardEvent, DragEvent } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FileView } from '@/core/files/model';
import { FILE_LIMITS } from '@/core/files/model';
import type { FilePlace } from '@/core/files/places';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { PrepareFailed, isPicture, prepareFile } from './prepare';

export interface Problem {
  key: string;
  params: Record<string, string | number>;
}

export interface Attachment {
  key: number;
  name: string;
  size: number;
  picture: string | null;
  progress: number;
  waiting: boolean;
  file: FileView | null;
  problem: Problem | null;
}

export interface Attachments {
  items: readonly Attachment[];
  files: FileView[];
  ids: string[];
  busy: boolean;
  problem: Problem | null;
  add: (files: Iterable<File>) => void;
  addText: (text: string) => void;
  remove: (key: number) => void;
  removeAll: () => void;
  clear: () => void;
}

const discard = (id: string) => void fetch(withBasePath(`/api/claude/files/${id}`), { method: 'DELETE' }).catch(() => undefined);

export const PASTE_AS_FILE = 50_000;
const AT_ONCE = 3;

function upload(url: string, name: string, body: Blob, onProgress: (share: number) => void): { done: Promise<FileView>; abort: () => void } {
  const request = new XMLHttpRequest();
  const done = new Promise<FileView>((resolve, reject) => {
    request.open('POST', url);
    request.setRequestHeader('x-file-name', encodeURIComponent(name));
    request.setRequestHeader('content-type', 'application/octet-stream');
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onerror = () => reject(new PrepareFailed('files.error.network', { name }));
    request.onabort = () => reject(new PrepareFailed('files.error.network', { name }));
    request.onload = () => {
      let answer: { file?: FileView; error?: string; params?: Problem['params'] } | null = null;
      try {
        answer = JSON.parse(request.responseText);
      } catch {
        answer = null;
      }
      if (answer?.file) resolve(answer.file);
      else reject(new PrepareFailed(answer?.error ?? (request.status === 413 ? 'files.error.proxy' : 'files.error.network'), { name, ...answer?.params }));
    };
    request.send(body);
  });
  return { done, abort: () => request.abort() };
}

export function useAttachments(place: FilePlace, projectId: string | null): Attachments {
  const t = useTranslator();
  const [items, setItems] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const counter = useRef(0);
  const pasted = useRef(0);
  const count = useRef(0);
  const running = useRef(new Map<number, () => void>());
  const waiting = useRef<{ key: number; file: File; name: string }[]>([]);
  const pictures = useRef(new Map<number, string>());
  const pumped = useRef<() => void>(() => undefined);

  useEffect(() => {
    const stops = running.current;
    const urls = pictures.current;
    return () => {
      waiting.current = [];
      for (const stop of stops.values()) stop();
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, []);

  const patch = useCallback((key: number, change: Partial<Attachment>) => setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item))), []);

  const forget = useCallback((key: number) => {
    waiting.current = waiting.current.filter((item) => item.key !== key);
    running.current.get(key)?.();
    const url = pictures.current.get(key);
    if (url) URL.revokeObjectURL(url);
    pictures.current.delete(key);
  }, []);

  const send = useCallback(
    async (key: number, file: File, name: string) => {
      let live = true;
      running.current.set(key, () => {
        live = false;
      });
      patch(key, { waiting: false });
      try {
        const ready = await prepareFile(file, name);
        if (!live) return;
        patch(key, { name: ready.name, size: ready.body.size });
        const query = new URLSearchParams({ place, ...(projectId ? { project: projectId } : {}) });
        const sending = upload(withBasePath(`/api/claude/files?${query}`), ready.name, ready.body, (progress) => patch(key, { progress }));
        running.current.set(key, sending.abort);
        patch(key, { file: await sending.done, progress: 1 });
      } catch (error) {
        patch(key, { problem: error instanceof PrepareFailed ? { key: error.key, params: error.params } : { key: 'files.error.network', params: { name } } });
      } finally {
        running.current.delete(key);
      }
    },
    [patch, place, projectId],
  );

  const pump = useCallback(() => {
    while (running.current.size < AT_ONCE) {
      const next = waiting.current.shift();
      if (!next) return;
      void send(next.key, next.file, next.name).finally(() => pumped.current());
    }
  }, [send]);

  useEffect(() => {
    pumped.current = pump;
  }, [pump]);

  const add = useCallback(
    (files: Iterable<File>) => {
      setProblem(null);
      const taken: Attachment[] = [];
      for (const file of files) {
        if (count.current >= FILE_LIMITS.perMessage) {
          setProblem({ key: 'files.error.count', params: { limit: FILE_LIMITS.perMessage } });
          break;
        }
        count.current += 1;
        const key = (counter.current += 1);
        const unnamed = !file.name || /^image\.(?:png|jpe?g|gif|webp)$/i.test(file.name);
        const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1] ?? file.type.split('/')[1] ?? 'png';
        const name = unnamed ? `${t('files.pastedImage', { number: (pasted.current += 1) })}.${extension}` : file.name;
        const picture = isPicture(file) ? URL.createObjectURL(file) : null;
        if (picture) pictures.current.set(key, picture);
        taken.push({ key, name, size: file.size, picture, progress: 0, waiting: true, file: null, problem: null });
        waiting.current.push({ key, file, name });
      }
      if (taken.length) setItems((list) => [...list, ...taken]);
      pump();
    },
    [pump, t],
  );

  const addText = useCallback((text: string) => add([new File([text], `${t('files.pastedText', { number: (pasted.current += 1) })}.txt`, { type: 'text/plain' })]), [add, t]);

  const remove = useCallback(
    (key: number) => {
      forget(key);
      count.current = Math.max(0, count.current - 1);
      setProblem(null);
      const file = items.find((item) => item.key === key)?.file;
      if (file) discard(file.id);
      setItems((list) => list.filter((item) => item.key !== key));
    },
    [forget, items],
  );

  const clear = useCallback(() => {
    waiting.current = [];
    for (const key of [...pictures.current.keys(), ...running.current.keys()]) forget(key);
    count.current = 0;
    setProblem(null);
    setItems([]);
  }, [forget]);

  const removeAll = useCallback(() => {
    for (const item of items) if (item.file) discard(item.file.id);
    clear();
  }, [items, clear]);

  return useMemo(() => {
    const files = items.flatMap((item) => (item.file ? [item.file] : []));
    return { items, files, ids: files.map((file) => file.id), busy: items.some((item) => !item.file && !item.problem), problem, add, addText, remove, removeAll, clear };
  }, [items, problem, add, addText, remove, removeAll, clear]);
}

export function filesPasted(event: ClipboardEvent, attachments: Attachments, textLimit = PASTE_AS_FILE): void {
  const files = [...event.clipboardData.files];
  if (files.length) {
    event.preventDefault();
    attachments.add(files);
    return;
  }
  const text = event.clipboardData.getData('text/plain');
  if (text.length > textLimit) {
    event.preventDefault();
    attachments.addText(text);
  }
}

export function useFileDrop(attachments: Attachments | null) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const carries = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  if (!attachments) return { over: false, props: {} };
  const leave = () => {
    depth.current = 0;
    setOver(false);
  };
  return {
    over,
    props: {
      onDragEnter: (event: DragEvent) => {
        if (!carries(event)) return;
        event.preventDefault();
        depth.current += 1;
        setOver(true);
      },
      onDragOver: (event: DragEvent) => {
        if (carries(event)) event.preventDefault();
      },
      onDragLeave: () => {
        depth.current -= 1;
        if (depth.current <= 0) leave();
      },
      onDrop: (event: DragEvent) => {
        if (!carries(event)) return;
        event.preventDefault();
        leave();
        attachments.add([...event.dataTransfer.files]);
      },
    },
  };
}
