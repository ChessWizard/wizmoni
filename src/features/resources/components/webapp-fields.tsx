'use client';

import { useState } from 'react';
import type { WebappConfig } from '@/core/resources/kinds';
import { WEB_FRAMEWORKS } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { SelectBox } from '@/shared/ui/select-box';

export function pagesOf(text: string): string[] {
  return [...new Set(text.split(/[\n,]+/).map((line) => line.trim()).filter(Boolean).map((line) => (line.startsWith('/') ? line : `/${line}`)))].slice(0, 20);
}

export function WebappFields({ value, onChange }: { value: WebappConfig; onChange: (patch: Partial<WebappConfig>) => void }) {
  const t = useTranslator();
  const [pages, setPages] = useState(value.pages.join('\n'));
  return (
    <div className="form-grid">
      <div className="field full">
        <label htmlFor="wa-url">{t('webapp.field.url')}</label>
        <input id="wa-url" className="input mono" value={value.url} onChange={(event) => onChange({ url: event.target.value })} placeholder="https://app.example.com" />
        <span className="hint">{t('webapp.field.urlHint')}</span>
      </div>
      <div className="field">
        <label htmlFor="wa-framework">{t('webapp.field.framework')}</label>
        <SelectBox id="wa-framework" className="select" value={value.framework} onChange={(event) => onChange({ framework: event.target.value as WebappConfig['framework'] })}>
          <option value="auto">{t('webapp.framework.auto')}</option>
          {WEB_FRAMEWORKS.map((framework) => (
            <option key={framework} value={framework}>
              {t(`web.framework.${framework}`)}
            </option>
          ))}
        </SelectBox>
        <span className="hint">{t('webapp.field.frameworkHint')}</span>
      </div>
      <div className="field">
        <label htmlFor="wa-slow">{t('webapp.field.slow')}</label>
        <input id="wa-slow" className="input" type="number" min={50} max={60_000} value={value.slowMs} onChange={(event) => onChange({ slowMs: Number(event.target.value) || 2_000 })} />
        <span className="hint">{t('webapp.field.slowHint')}</span>
      </div>
      <div className="field full">
        <label htmlFor="wa-pages">{t('webapp.field.pages')}</label>
        <textarea
          id="wa-pages"
          className="textarea mono"
          rows={4}
          value={pages}
          onChange={(event) => {
            setPages(event.target.value);
            onChange({ pages: pagesOf(event.target.value) });
          }}
          placeholder={'/login\n/pricing'}
          spellCheck={false}
        />
        <span className="hint">{t('webapp.field.pagesHint')}</span>
      </div>
      <div className="field">
        <span className="label">{t('webapp.field.assets')}</span>
        <label className="check">
          <input type="checkbox" checked={value.assets} onChange={(event) => onChange({ assets: event.target.checked })} />
          {t('webapp.field.assetsOn')}
        </label>
        <span className="hint">{t('webapp.field.assetsHint')}</span>
      </div>
      {value.assets ? (
        <div className="field">
          <label htmlFor="wa-budget">{t('webapp.field.budget')}</label>
          <input id="wa-budget" className="input" type="number" min={50} max={50_000} value={value.budgetKb} onChange={(event) => onChange({ budgetKb: Number(event.target.value) || 1_500 })} />
          <span className="hint">{t('webapp.field.budgetHint')}</span>
        </div>
      ) : null}
    </div>
  );
}
