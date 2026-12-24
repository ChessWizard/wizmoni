'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import type { Flash } from '@/features/onprem/components/onprem-bits';
import { Problem, useRun } from '@/features/onprem/components/onprem-bits';
import { saveProductAction } from '../actions';

export function ProductForm({ product, onSaved }: { product: { id: string; name: string; description: string; supportedLines: number } | null; onSaved?: (flash: Flash) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [draft, setDraft] = useState({ name: product?.name ?? '', description: product?.description ?? '', lines: String(product?.supportedLines ?? 3) });
  const { pending, failure, run } = useRun();
  const set = (change: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...change }));
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => saveProductAction(product?.id ?? null, { name: draft.name, description: draft.description, supportedLines: Number(draft.lines) }),
          (outcome) => (product ? onSaved?.({ tone: 'ok', text: t('form.saved') }) : router.push(`/products/${outcome.id}?tab=keys`)),
        );
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="product-name">{t('products.field.name')}</label>
          <input id="product-name" className="input" required maxLength={80} value={draft.name} placeholder="Orders Suite" autoComplete="off" onChange={(event) => set({ name: event.target.value })} />
          <span className="xs muted">{t(product ? 'products.field.nameFixed' : 'products.field.nameHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="product-lines">{t('products.field.lines')}</label>
          <input id="product-lines" className="input" type="number" min={1} max={20} required value={draft.lines} onChange={(event) => set({ lines: event.target.value })} />
          <span className="xs muted">{t('products.field.linesHint', { count: Number(draft.lines) || 0 })}</span>
        </div>
        <div className="field full">
          <label htmlFor="product-description">{t('products.field.description')}</label>
          <textarea id="product-description" className="input" rows={2} maxLength={500} value={draft.description} onChange={(event) => set({ description: event.target.value })} />
        </div>
      </div>
      <Problem failure={failure} />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending || !draft.name.trim()}>
          <Icon name={pending ? 'refresh' : 'check'} size={15} className={pending ? 'spin' : undefined} />
          {t(product ? 'common.save' : 'products.create')}
        </button>
      </div>
    </form>
  );
}
