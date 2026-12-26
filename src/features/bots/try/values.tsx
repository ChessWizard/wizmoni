'use client';

import { useTranslator } from '@/shared/i18n/provider';

export function Values({ values }: { values: readonly { name: string; value: string; secret?: boolean }[] }) {
  const t = useTranslator();
  if (!values.length) return <p className="hint">{t('botflow.sim.noValues')}</p>;
  return (
    <dl className="bf-values">
      {values.map((item) => (
        <div key={item.name}>
          <dt>{item.name}</dt>
          <dd>{item.secret ? '••••' : item.value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
