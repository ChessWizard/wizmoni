'use client';

import { useState, useTransition } from 'react';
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

function RuleEditor({ projectId, rule, canConfigure }: { projectId: string; rule: RuleRow; canConfigure: boolean }) {
  const t = useTranslator();
  const locale = useLocale();
  const [enabled, setEnabled] = useState(rule.enabled);
  const [params, setParams] = useState<Record<string, number | string | boolean>>(rule.params);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const editable = Object.entries(rule.defaults).filter(([key]) => key !== '_');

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
          <input type="checkbox" checked={enabled} disabled={!canConfigure} onChange={(event) => setEnabled(event.target.checked)} />
          {t('rules.enabled')}
        </label>
        {editable.map(([key, fallback]) => (
          <label key={key} className="row small" style={{ gap: 6 }}>
            <span className="mono xs">{key}</span>
            {typeof fallback === 'boolean' ? (
              <input type="checkbox" checked={Boolean(params[key])} disabled={!canConfigure} onChange={(event) => setParams({ ...params, [key]: event.target.checked })} />
            ) : (
              <input
                className="input"
                style={{ width: typeof fallback === 'number' ? 90 : 120, padding: '4px 8px' }}
                type={typeof fallback === 'number' ? 'number' : 'text'}
                step="any"
                value={String(params[key] ?? fallback)}
                disabled={!canConfigure}
                onChange={(event) => setParams({ ...params, [key]: typeof fallback === 'number' ? Number(event.target.value) : event.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      {canConfigure ? (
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

export function RulesView({ projectId, rules, canConfigure }: { projectId: string; rules: RuleRow[]; canConfigure: boolean }) {
  const t = useTranslator();
  return (
    <Panel title={t('rules.title')} icon="shield">
      <div className="stack">
        <p className="muted small">{t('rules.lede')}</p>
        {rules.map((rule) => (
          <RuleEditor key={rule.key} projectId={projectId} rule={rule} canConfigure={canConfigure} />
        ))}
      </div>
    </Panel>
  );
}
