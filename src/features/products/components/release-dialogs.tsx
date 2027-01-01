'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { dayOf } from '@/core/onprem/dates';
import type { ReleaseContent, ReleaseKind } from '@/core/onprem/release';
import { RELEASE_KINDS } from '@/core/onprem/release';
import type { ReleaseLine } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { DialogButtons, Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import type { Failure, Flash } from '@/features/onprem/components/onprem-bits';
import { Problem, useRun } from '@/features/onprem/components/onprem-bits';
import { saveReleaseAction } from '../actions';

function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(file.name));
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ''));
    reader.readAsDataURL(file);
  });
}

interface Picked {
  manifest: File | null;
  signature: File | null;
  bundle: File | null;
}

function sortFiles(files: readonly File[]): Picked {
  const by = (test: (name: string) => boolean) => files.find((file) => test(file.name.toLowerCase())) ?? null;
  return { manifest: by((name) => name.endsWith('.json')), signature: by((name) => name.endsWith('.sig')), bundle: by((name) => name.endsWith('.tar.gz') || name.endsWith('.tgz')) };
}

async function upload(productId: string, picked: Picked): Promise<Failure | { id: string }> {
  if (!picked.manifest || !picked.signature) return { error: 'products.error.upload' };
  try {
    const [manifest, signature, bundle] = await Promise.all([base64Of(picked.manifest), base64Of(picked.signature), picked.bundle ? base64Of(picked.bundle) : null]);
    const signed = atob(signature).trim();
    const response = await fetch(withBasePath(`/api/products/${productId}/releases`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ manifest, signature: /^[A-Za-z0-9+/\s]+={0,2}$/.test(signed) ? signed : signature, bundle }) });
    const body = (await response.json().catch(() => null)) as Failure | { id: string } | null;
    return body ?? { error: 'products.error.upload', detail: `HTTP ${response.status}` };
  } catch (error) {
    return { error: 'products.error.upload', detail: error instanceof Error ? error.message : String(error) };
  }
}

export function UploadDialog({ productId, onClose }: { productId: string; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const { pending, failure, run } = useRun();
  const picked = sortFiles(files);
  const rows = [
    { key: 'manifest', file: picked.manifest, needed: true, name: 'release.json' },
    { key: 'signature', file: picked.signature, needed: true, name: 'release.json.sig' },
    { key: 'bundle', file: picked.bundle, needed: false, name: 'bundle.tar.gz' },
  ] as const;
  return (
    <Modal open onClose={onClose} title={t('products.upload.title')} footer={<DialogButtons form="release-upload" onCancel={onClose} pending={pending} disabled={!picked.manifest || !picked.signature} icon="upload" label={t('products.upload.send')} />}>
      <form
        id="release-upload"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => upload(productId, picked),
            (outcome) => router.push(`/products/${productId}/releases/${outcome.id}`),
          );
        }}
      >
        <p className="small muted">{t('products.upload.body')}</p>
        <div className="field">
          <label htmlFor="release-files">{t('products.upload.files')}</label>
          <input id="release-files" className="input" type="file" multiple accept=".json,.sig,.gz,.tgz" onChange={(event) => setFiles([...(event.target.files ?? [])])} />
        </div>
        <ul className="op-delivery">
          {rows.map((row) => (
            <li key={row.key} data-on={row.file !== null}>
              <Icon name={row.file ? 'check' : row.needed ? 'clock' : 'minus'} size={15} />
              <span className="small">
                <code>{row.name}</code> <span className="muted">{row.file ? `${row.file.name} · ${format.bytes(row.file.size)}` : t(row.needed ? 'products.upload.needed' : 'products.upload.optional')}</span>
              </span>
            </li>
          ))}
        </ul>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

export type EditableRelease = ReleaseLine & { content: ReleaseContent };

function draftOf(release: EditableRelease | null, today: string) {
  return {
    version: release?.version ?? '',
    kind: release?.kind ?? ('feature' as ReleaseKind),
    released: release ? dayOf(release.releasedAt) : today,
    minFrom: release?.minFrom ?? '',
    requiredStop: release?.requiredStop ?? false,
    reversible: release?.reversible ?? true,
    downtime: release?.downtimeMin === null || release?.downtimeMin === undefined ? '' : String(release.downtimeMin),
    deadline: release?.deadline ? dayOf(release.deadline) : '',
    en: release?.notes.en ?? '',
    tr: release?.notes.tr ?? '',
    images: (release?.content.images ?? []).map((image) => `${image.ref}${image.tag ? `:${image.tag}` : ''}@${image.digest}`).join('\n'),
    env: Object.entries(release?.content.env ?? {})
      .map(([name, value]) => `${name}=${value}`)
      .join('\n'),
  };
}

const linesOf = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export function ReleaseDialog({ productId, release, onClose, onDone }: { productId: string; release: EditableRelease | null; onClose: () => void; onDone: (flash: Flash, id: string) => void }) {
  const t = useTranslator();
  const today = dayOf(useNow());
  const [draft, setDraft] = useState(() => draftOf(release, today));
  const { pending, failure, run } = useRun();
  const set = (change: Partial<ReturnType<typeof draftOf>>) => setDraft((old) => ({ ...old, ...change }));
  const signed = release?.signed ?? false;
  return (
    <Modal open size="lg" onClose={onClose} title={release ? t('products.release.editTitle', { version: release.version }) : t('products.release.newTitle')} footer={<DialogButtons form="release-form" onCancel={onClose} pending={pending} disabled={!draft.version.trim()} icon="check" label={t('common.save')} />}>
      <form
        id="release-form"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () =>
              saveReleaseAction(productId, release?.id ?? null, {
                version: draft.version,
                kind: draft.kind,
                released: draft.released,
                minFrom: draft.minFrom,
                requiredStop: draft.requiredStop,
                reversible: draft.reversible,
                downtimeMin: draft.downtime.trim() ? Number(draft.downtime) : null,
                deadline: draft.deadline,
                notes: { en: draft.en, tr: draft.tr },
                images: linesOf(draft.images),
                env: linesOf(draft.env),
              }),
            (outcome) => onDone({ tone: 'ok', text: t(release ? 'form.saved' : 'products.saved.release') }, outcome.id),
          );
        }}
      >
        <Notice>{t(signed ? 'products.release.signedEdit' : 'products.release.unsignedHint')}</Notice>
        <div className="form-grid">
          {signed ? null : (
            <>
              <div className="field">
                <label htmlFor="release-version">{t('products.release.version')}</label>
                <input id="release-version" className="input mono" required maxLength={60} value={draft.version} placeholder="1.6.0" spellCheck={false} autoComplete="off" onChange={(event) => set({ version: event.target.value })} />
                <span className="xs muted">{t('products.release.versionHint')}</span>
              </div>
              <div className="field">
                <label htmlFor="release-day">{t('products.release.day')}</label>
                <input id="release-day" className="input" type="date" required value={draft.released} onChange={(event) => set({ released: event.target.value })} />
                <span className="xs muted">{t('products.release.dayHint')}</span>
              </div>
              <Choices name="release-kind" label={t('products.release.kind')} value={draft.kind} onChange={(kind) => set({ kind })} options={RELEASE_KINDS.map((kind) => ({ value: kind, title: t(`products.releaseKind.${kind}`), about: t(`products.releaseKind.${kind}Hint`) }))} />
              <div className="field">
                <label htmlFor="release-from">{t('products.release.minFrom')}</label>
                <input id="release-from" className="input mono" maxLength={60} value={draft.minFrom} placeholder="1.4.0" spellCheck={false} autoComplete="off" onChange={(event) => set({ minFrom: event.target.value })} />
                <span className="xs muted">{t('products.release.minFromHint')}</span>
              </div>
              <div className="field">
                <label htmlFor="release-downtime">{t('products.release.downtime')}</label>
                <input id="release-downtime" className="input" type="number" min={0} max={1440} value={draft.downtime} onChange={(event) => set({ downtime: event.target.value })} />
                <span className="xs muted">{t('products.release.downtimeHint')}</span>
              </div>
              <div className="field full">
                <label className="env-switch">
                  <input type="checkbox" checked={draft.requiredStop} onChange={(event) => set({ requiredStop: event.target.checked })} />
                  <span>
                    <strong>{t('products.release.requiredStop')}</strong>
                    <span className="xs muted">{t('products.release.requiredStopHint')}</span>
                  </span>
                </label>
              </div>
              <div className="field full">
                <label className="env-switch">
                  <input type="checkbox" checked={draft.reversible} onChange={(event) => set({ reversible: event.target.checked })} />
                  <span>
                    <strong>{t('products.release.reversible')}</strong>
                    <span className="xs muted">{t('products.release.reversibleHint')}</span>
                  </span>
                </label>
              </div>
            </>
          )}
          <div className="field">
            <label htmlFor="release-deadline">{t('products.release.deadline')}</label>
            <input id="release-deadline" className="input" type="date" value={draft.deadline} onChange={(event) => set({ deadline: event.target.value })} />
            <span className="xs muted">{t('products.release.deadlineHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="release-notes-tr">{t('products.release.notesTr')}</label>
            <textarea id="release-notes-tr" className="input" rows={4} maxLength={8000} value={draft.tr} onChange={(event) => set({ tr: event.target.value })} />
          </div>
          <div className="field full">
            <label htmlFor="release-notes-en">{t('products.release.notesEn')}</label>
            <textarea id="release-notes-en" className="input" rows={4} maxLength={8000} value={draft.en} onChange={(event) => set({ en: event.target.value })} />
            <span className="xs muted">{t('products.release.notesHint')}</span>
          </div>
        </div>
        {signed ? null : (
          <details className="env-details">
            <summary>{t('products.release.technical')}</summary>
            <div className="stack">
              <div className="field">
                <label htmlFor="release-images">{t('products.release.images')}</label>
                <textarea id="release-images" className="input mono" rows={3} spellCheck={false} placeholder={'registry.example.com/orders-api:1.6.0@sha256:…'} value={draft.images} onChange={(event) => set({ images: event.target.value })} />
                <span className="xs muted">{t('products.release.imagesHint')}</span>
              </div>
              <div className="field">
                <label htmlFor="release-env">{t('products.release.env')}</label>
                <textarea id="release-env" className="input mono" rows={2} spellCheck={false} placeholder="IMAGE_TAG=1.6.0" value={draft.env} onChange={(event) => set({ env: event.target.value })} />
                <span className="xs muted">{t('products.release.envHint')}</span>
              </div>
            </div>
          </details>
        )}
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}
