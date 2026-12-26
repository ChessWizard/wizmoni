'use client';

import { useState, useTransition } from 'react';
import { CONFIRM_KEYS } from '@/core/insights/confirm';
import { useAllowed } from '@/features/access/components/access-provider';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { Chip, Panel } from '@/shared/ui/primitives';
import { resetRuleAction, saveRuleAction } from '../actions';

export interface RuleRow {
  key: string;
  appliesTo: string;
  category: string;
  defaults: Record<string, number | string | boolean>;
  enabled: boolean;
  params: Record<string, number | string | boolean>;
  overridden: boolean;
}

function RuleEditor({ projectId, rule }: { projectId: string; rule: RuleRow }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const [enabled, setEnabled] = useState(rule.enabled);
  const [params, setParams] = useState<Record<string, number | string | boolean>>(rule.params);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const confirmKeys = CONFIRM_KEYS as readonly string[];
  const editable = Object.entries(rule.defaults).filter(([key]) => key !== '_' && !confirmKeys.includes(key));
  const confirming = Object.entries(rule.defaults).filter(([key]) => confirmKeys.includes(key));

  return (
    <div className="action-card">
      <div className="row spread wrap">
        <div className="stack" style={{ gap: 2 }}>
          <b>{translateDynamic(locale, `rule.${rule.key}.title`, undefined, rule.key)}</b>
          <span className="mono xs faint">{rule.key}</span>
        </div>
        <div className="row">
          <Chip tone="accent">{t(`kind.${rule.appliesTo}` as Parameters<typeof t>[0])}</Chip>
          <Chip>{t(`category.${rule.category}` as Parameters<typeof t>[0])}</Chip>
          {rule.overridden ? <Chip tone="info">{t('rules.overridden')}</Chip> : null}
        </div>
      </div>
      <div className="small muted">{translateDynamic(locale, `rule.${rule.key}.about`)}</div>
      <div className="row wrap" style={{ gap: 14 }}>
        <label className="check">
          <input type="checkbox" checked={enabled} disabled={!allowed('insights.rules.manage')} onChange={(event) => setEnabled(event.target.checked)} />
          {t('rules.enabled')}
        </label>
        {editable.map(([key, fallback]) => (
          <label key={key} className="row small" style={{ gap: 6 }}>
            <span className="mono xs">{key}</span>
            {typeof fallback === 'boolean' ? (
              <input type="checkbox" checked={Boolean(params[key])} disabled={!allowed('insights.rules.manage')} onChange={(event) => setParams({ ...params, [key]: event.target.checked })} />
            ) : (
              <input
                className="input"
                style={{ width: typeof fallback === 'number' ? 90 : 120, padding: '4px 8px' }}
                type={typeof fallback === 'number' ? 'number' : 'text'}
                step="any"
                value={String(params[key] ?? fallback)}
                disabled={!allowed('insights.rules.manage')}
                onChange={(event) => setParams({ ...params, [key]: typeof fallback === 'number' ? Number(event.target.value) : event.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      {confirming.length ? (
        <div className="row wrap small" style={{ gap: 14 }}>
          <span className="muted" title={t('rules.confirm.hint')}>
            <Icon name="shield" size={12} /> {t('rules.confirm.title')}
          </span>
          {confirming.map(([key, fallback]) => (
            <label key={key} className="row small" style={{ gap: 6 }}>
              <span className="xs">{t(key === 'confirmFrames' ? 'rules.confirm.frames' : 'rules.confirm.minutes')}</span>
              <input
                className="input"
                style={{ width: 80, padding: '4px 8px' }}
                type="number"
                min={key === 'confirmFrames' ? 1 : 0}
                step={1}
                value={String(params[key] ?? fallback)}
                disabled={!allowed('insights.rules.manage')}
                onChange={(event) => setParams({ ...params, [key]: Number(event.target.value) })}
              />
            </label>
          ))}
        </div>
      ) : null}
      {allowed('insights.rules.manage') ? (
        <div className="row">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await saveRuleAction(projectId, rule.key, enabled, params);
                setSaved(true);
                setTimeout(() => setSaved(false), 1500);
              })
            }
          >
            <Icon name={saved ? 'check' : 'refresh'} size={13} />
            {saved ? t('form.saved') : t('common.save')}
          </button>
          {rule.overridden ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  await resetRuleAction(projectId, rule.key);
                  setEnabled(true);
                  setParams(rule.defaults);
                })
              }
            >
              {t('rules.reset')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function RulesView({ projectId, rules }: { projectId: string; rules: RuleRow[] }) {
  const t = useTranslator();
  return (
    <Panel title={t('rules.title')} icon="shield">
      <div className="stack">
        <p className="muted small">{t('rules.lede')}</p>
        {rules.map((rule) => (
          <RuleEditor key={rule.key} projectId={projectId} rule={rule} />
        ))}
      </div>
    </Panel>
  );
}
