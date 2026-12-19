'use client';

import { useState, useTransition } from 'react';
import type { AccessScope, Grant, GrantRole } from '@/core/bots/model';
import { ACCESS_SCOPES, GRANT_ROLES, MAX_BOT_PROJECTS, PUBLIC_SCOPES, RESOURCE_SCOPES, ROLE_SCOPES, orderedScopes, roleOfScopes, scopesOfRole } from '@/core/bots/model';
import type { BotRecord, GrantView } from '@/services/bots/repo';
import type { ProjectOption } from '@/services/bots/views';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { saveGrantsAction } from '../actions';

interface Draft {
  projectId: string;
  scopes: AccessScope[];
  resources: string[];
  limited: boolean;
}

function draftOf(grant: GrantView): Draft {
  return { projectId: grant.projectId, scopes: [...grant.scopes], resources: [...grant.resources], limited: grant.resources.length > 0 };
}

function ResourcePicker({ project, chosen, onChange }: { project: ProjectOption; chosen: string[]; onChange: (next: string[]) => void }) {
  const t = useTranslator();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const shown = needle ? project.resources.filter((resource) => resource.name.toLowerCase().includes(needle) || resource.kind.includes(needle)) : project.resources;
  if (!project.resources.length) return <span className="small muted">{t('bots.access.noResources')}</span>;
  return (
    <div className="stack-xs">
      {project.resources.length > 8 ? <input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('bots.access.searchResources')} /> : null}
      <div className="bot-resource-list check-grid">
        {shown.map((resource) => (
          <label key={resource.id} className="check">
            <input type="checkbox" checked={chosen.includes(resource.id)} onChange={(event) => onChange(event.target.checked ? [...chosen, resource.id] : chosen.filter((id) => id !== resource.id))} />
            <span className="trunc">{resource.name}</span> <span className="xs muted">{resource.kind}</span>
          </label>
        ))}
      </div>
      <span className="hint">{t('bots.access.chosen', { count: chosen.length, total: project.resources.length })}</span>
    </div>
  );
}

export function BotAccess({ bot, grants, projects }: { bot: BotRecord; grants: GrantView[]; projects: ProjectOption[] }) {
  const t = useTranslator();
  const external = bot.audience === 'external';
  const [drafts, setDrafts] = useState<Draft[]>(grants.map(draftOf));
  const [adding, setAdding] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const projectOf = (id: string) => projects.find((project) => project.id === id) ?? null;
  const available = projects.filter((project) => !drafts.some((draft) => draft.projectId === project.id));
  const update = (projectId: string, change: Partial<Draft>) => setDrafts((current) => current.map((draft) => (draft.projectId === projectId ? { ...draft, ...change } : draft)));

  const add = () => {
    if (!adding) return;
    const role = external ? 'public' : 'observer';
    setDrafts((current) => [...current, { projectId: adding, scopes: [...ROLE_SCOPES[role]], resources: [], limited: false }]);
    setAdding('');
  };

  const save = () =>
    start(async () => {
      const payload: Grant[] = drafts.map((draft) => ({
        projectId: draft.projectId,
        role: roleOfScopes(draft.scopes),
        scopes: external ? [...PUBLIC_SCOPES] : orderedScopes(draft.scopes),
        resources: draft.limited && !external ? draft.resources : [],
      }));
      setResult(await saveGrantsAction(bot.id, payload));
    });

  return (
    <div className="stack">
      <Notice tone="info">{t(external ? 'bots.access.ledeExternal' : 'bots.access.lede', { name: bot.name })}</Notice>
      {drafts.length === 0 ? <Notice tone="warn">{t('bots.access.none')}</Notice> : null}
      {drafts.map((draft) => {
        const project = projectOf(draft.projectId);
        const role = roleOfScopes(draft.scopes);
        const resourceScoped = draft.scopes.some((scope) => RESOURCE_SCOPES.includes(scope));
        return (
          <section key={draft.projectId} className="bot-grant">
            <div className="row spread">
              <div className="row" style={{ minWidth: 0 }}>
                <Icon name="layers" size={16} />
                <strong className="trunc">{project?.name ?? draft.projectId}</strong>
                {project ? <span className="mono small muted">{project.slug}</span> : null}
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDrafts((current) => current.filter((item) => item.projectId !== draft.projectId))}>
                <Icon name="trash" size={14} />
                {t('bots.access.remove')}
              </button>
            </div>
            {external ? (
              <span className="small muted">{t('bots.access.externalScope')}</span>
            ) : (
              <>
                <div className="field">
                  <label htmlFor={`role-${draft.projectId}`}>{t('bots.access.role')}</label>
                  <SelectBox id={`role-${draft.projectId}`} className="select" value={role} onChange={(event) => update(draft.projectId, { scopes: scopesOfRole(event.target.value as GrantRole, draft.scopes) })}>
                    {GRANT_ROLES.map((value) => (
                      <option key={value} value={value} disabled={value === 'custom' && role !== 'custom'}>
                        {t(`bots.role.${value}`)}
                      </option>
                    ))}
                  </SelectBox>
                  <span className="hint">{t(`bots.role.${role}Hint`)}</span>
                </div>
                <fieldset className="bot-group stack-xs">
                  <legend className="label">{t('bots.access.scopes')}</legend>
                  <div className="check-grid">
                    {ACCESS_SCOPES.map((scope) => (
                      <label key={scope} className="check" title={t(`bots.scope.${scope}Hint`)}>
                        <input
                          type="checkbox"
                          checked={draft.scopes.includes(scope)}
                          onChange={(event) => update(draft.projectId, { scopes: orderedScopes(event.target.checked ? [...draft.scopes, scope] : draft.scopes.filter((item) => item !== scope)) })}
                        />
                        {t(`bots.scope.${scope}`)}
                      </label>
                    ))}
                  </div>
                  {draft.scopes.includes('logs') ? <span className="hint">{t('bots.access.logsHint')}</span> : null}
                </fieldset>
                {resourceScoped && project ? (
                  <div className="field">
                    <label className="check">
                      <input type="checkbox" checked={draft.limited} onChange={(event) => update(draft.projectId, { limited: event.target.checked })} />
                      {t('bots.access.limit')}
                    </label>
                    <span className="hint">{t('bots.access.limitHint')}</span>
                    {draft.limited ? <ResourcePicker project={project} chosen={draft.resources} onChange={(next) => update(draft.projectId, { resources: next })} /> : null}
                  </div>
                ) : null}
              </>
            )}
          </section>
        );
      })}

      <Panel title={t('bots.access.add')} icon="plus">
        {available.length && drafts.length < MAX_BOT_PROJECTS ? (
          <div className="row wrap">
            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
              <SelectBox className="select" value={adding} onChange={(event) => setAdding(event.target.value)} aria-label={t('bots.access.add')}>
                <option value="">{t('bots.access.pick')}</option>
                {available.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </SelectBox>
            </div>
            <button type="button" className="btn" disabled={!adding} onClick={add}>
              {t('bots.access.addButton')}
            </button>
          </div>
        ) : (
          <span className="small muted">{t('bots.access.allAdded')}</span>
        )}
      </Panel>

      <div className="row">
        <button type="button" className="btn btn-primary" disabled={pending || (!external && drafts.some((draft) => !draft.scopes.length || (draft.limited && !draft.resources.length)))} onClick={save}>
          {t('common.save')}
        </button>
        <FormResultLine result={result} />
      </div>
    </div>
  );
}
