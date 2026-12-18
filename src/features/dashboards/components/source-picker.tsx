'use client';

import { useEffect, useState } from 'react';
import { QUERY_GROUPS } from '@/core/explorer/catalog';
import type { SqlDialect } from '@/core/sql/complete';
import type { QueryOffer } from '@/services/explorer/run';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { queryOffersAction } from '@/features/dashboards/actions';
import { SqlEditor } from './sql-editor';
import type { DashboardSources } from './labels';
import type { WidgetProject } from './widget-content';
import { useQueryError } from './query-widget';

const WORD_OPTIONS = new Set(['all', 'any', 'slow', 'failed']);

export const DEFAULT_QUERY: Record<string, string> = { postgres: 'pg.sql', clickhouse: 'ch.sql', nats: 'nats.streams', redis: 'redis.info' };

export interface SourceValue {
  resourceId: string;
  query: string;
  params: Record<string, string>;
  member: string | null;
}

interface Offer {
  resourceId: string;
  queries: QueryOffer[];
  members: { id: string; name: string; host: string }[];
  error: string | null;
}

function useOffer(projectId: string, resourceId: string): Offer | null {
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    if (!resourceId) return;
    let live = true;
    queryOffersAction(projectId, resourceId)
      .then((result) => {
        if (live) setOffer('error' in result ? { resourceId, queries: [], members: [], error: result.error } : { resourceId, ...result, error: null });
      })
      .catch(() => {
        if (live) setOffer({ resourceId, queries: [], members: [], error: 'dashboards.query.offersFailed' });
      });
    return () => {
      live = false;
    };
  }, [projectId, resourceId]);
  return offer?.resourceId === resourceId ? offer : null;
}

function needsInput(offer: QueryOffer | undefined): boolean {
  return Boolean(offer?.params.some((param) => param.required && param.default === undefined));
}

export function SourcePicker({
  project,
  sources,
  value,
  idPrefix,
  help,
  helpLabel,
  onChange,
  onRun,
}: {
  project: WidgetProject;
  sources: DashboardSources;
  value: SourceValue;
  idPrefix: string;
  help: (key: string) => string;
  helpLabel: string;
  onChange: (patch: Partial<SourceValue>, runnable: boolean) => void;
  onRun: (params: Record<string, string>) => void;
}) {
  const t = useTranslator();
  const errorText = useQueryError();
  const offer = useOffer(project.id, value.resourceId);
  const current = offer?.queries.find((item) => item.id === value.query);
  const dialect: SqlDialect | null = value.query === 'pg.sql' ? 'postgres' : value.query === 'ch.sql' ? 'clickhouse' : null;
  const setParam = (name: string, text: string) => onChange({ params: { ...value.params, [name]: text } }, false);
  const pickResource = (resourceId: string) => {
    const kind = sources.resources.find((item) => item.id === resourceId)?.kind ?? '';
    const query = DEFAULT_QUERY[kind] ?? '';
    onChange({ resourceId, query, params: {}, member: null }, Boolean(query));
  };
  const pickQuery = (query: string) => onChange({ query, params: {} }, Boolean(query) && !needsInput(offer?.queries.find((item) => item.id === query)));

  return (
    <>
      <div className="field">
        <FieldLabel htmlFor={`${idPrefix}-resource`} help={help('queryResource')} helpLabel={helpLabel}>
          {t('dashboards.editor.resource')}
        </FieldLabel>
        <SelectBox id={`${idPrefix}-resource`} className="select" value={value.resourceId} onChange={(event) => pickResource(event.target.value)}>
          {sources.resources.map((resource) => (
            <option key={resource.id} value={resource.id}>
              {resource.name} · {t(`kind.${resource.kind}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
      </div>

      <div className="field">
        <FieldLabel htmlFor={`${idPrefix}-query`} help={help('query')} helpLabel={helpLabel}>
          {t('dashboards.query.query')}
        </FieldLabel>
        {!offer ? (
          <InlineSkeleton lines={1} />
        ) : offer.error ? (
          <span className="error-text small">{errorText(offer.error)}</span>
        ) : (
          <SelectBox id={`${idPrefix}-query`} className="select" value={current ? value.query : ''} onChange={(event) => pickQuery(event.target.value)}>
            {!current ? <option value="">{t('dashboards.query.pickQuery')}</option> : null}
            {QUERY_GROUPS.filter((group) => offer.queries.some((item) => item.group === group)).map((group) => (
              <optgroup key={group} label={t(`explorer.group.${group}` as MessageKey)}>
                {offer.queries
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {t(`explorer.q.${item.id}.title` as MessageKey)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </SelectBox>
        )}
        {current && hasKey(`explorer.q.${current.id}.about`) ? <span className="hint">{t(`explorer.q.${current.id}.about` as MessageKey)}</span> : null}
      </div>

      {offer?.members.length ? (
        <div className="field">
          <FieldLabel htmlFor={`${idPrefix}-member`} help={help('queryMember')} helpLabel={helpLabel}>
            {t('dashboards.query.member')}
          </FieldLabel>
          <SelectBox id={`${idPrefix}-member`} className="select" value={value.member ?? ''} onChange={(event) => onChange({ member: event.target.value || null }, false)}>
            <option value="">{t('dashboards.query.allMembers')}</option>
            {offer.members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </SelectBox>
        </div>
      ) : null}

      {current?.params.filter((param) => !(dialect === 'postgres' && param.name === 'database' && current.params.some((item) => item.type === 'sql'))).map((param) => (
        <div key={param.name} className="field">
          <label htmlFor={`${idPrefix}-param-${param.name}`}>
            {t(`explorer.param.${param.name}` as MessageKey)}
            {param.required ? ' *' : ''}
          </label>
          {param.type === 'select' ? (
            <SelectBox id={`${idPrefix}-param-${param.name}`} className="select" value={value.params[param.name] ?? param.default ?? ''} onChange={(event) => setParam(param.name, event.target.value)}>
              {(param.options ?? []).map((option) => (
                <option key={option} value={option}>
                  {WORD_OPTIONS.has(option) ? t(`explorer.option.${option}` as MessageKey) : option}
                </option>
              ))}
            </SelectBox>
          ) : param.type === 'sql' && dialect ? (
            <SqlEditor
              id={`${idPrefix}-param-${param.name}`}
              projectId={project.id}
              resourceId={value.resourceId}
              member={value.member}
              dialect={dialect}
              value={value.params[param.name] ?? param.default ?? ''}
              database={value.params.database?.trim() || null}
              onChange={(sql) => setParam(param.name, sql)}
              onDatabase={current?.params.some((item) => item.name === 'database') ? (database) => setParam('database', database) : null}
              onRun={(sql) => onRun({ ...value.params, [param.name]: sql })}
            />
          ) : param.type === 'sql' ? (
            <>
              <textarea
                id={`${idPrefix}-param-${param.name}`}
                className="textarea mono query-sql"
                rows={8}
                spellCheck={false}
                value={value.params[param.name] ?? param.default ?? ''}
                onChange={(event) => setParam(param.name, event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    onRun({ ...value.params, [param.name]: event.currentTarget.value });
                  }
                }}
              />
              <span className="hint">
                <InlineMarkdown text={t('dashboards.query.variables')} />
              </span>
            </>
          ) : (
            <input
              id={`${idPrefix}-param-${param.name}`}
              className={cn('input', param.type !== 'number' && 'mono')}
              type={param.type === 'number' ? 'number' : 'text'}
              min={param.min}
              max={param.max}
              value={value.params[param.name] ?? ''}
              placeholder={param.default ?? ''}
              onChange={(event) => setParam(param.name, event.target.value)}
            />
          )}
        </div>
      ))}

    </>
  );
}
