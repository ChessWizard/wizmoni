'use client';

import { useMemo, useState, useTransition } from 'react';
import type { ProjectRole } from '@/core/auth/access';
import { PROJECT_ROLES } from '@/core/auth/access';
import type { CleanAdvice } from '@/core/auth/advisor';
import type { Area, ClaimOverrides, Claims } from '@/core/auth/claims';
import { AREAS, AREA_GROUPS, CONSOLE_AREAS, areasOfSegment, claimChanges, claimsOf, levelAtLeast, permits } from '@/core/auth/claims';
import { capClaims, capGrants, levelAllowed, rebase } from '@/core/auth/drafts';
import type { Role } from '@/core/auth/roles';
import { ROLES, canAssign } from '@/core/auth/roles';
import type { AssistantGrants, AssistantOverrides } from '@/core/claude/access';
import { ASSISTANT_GRANTS, FULL_ACCESS, assistantOf } from '@/core/claude/access';
import { PROJECT_SECTIONS } from '@/features/shell/nav';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import { saveUserAccessAction } from '../role-actions';
import { AdvicePanel } from './advice-panel';
import { FormResultLine } from './form-result';
import { LevelChip, LevelSteps } from './level-steps';
import type { AccessCatalog } from './roles-panel';

export interface PersonAccessRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  claims: ClaimOverrides;
  assistant: AssistantOverrides;
  projects: { slug: string; role: ProjectRole }[];
}

export interface OwnAccess {
  claims: Claims;
  grants: AssistantGrants;
}

type ProjectDraft = Record<string, ProjectRole | null>;

export function effectiveClaims(catalog: AccessCatalog, person: Pick<PersonAccessRow, 'role' | 'claims'>): Claims {
  return claimsOf(person.role, { [person.role]: catalog.roles[person.role] }, person.claims);
}

export function effectiveGrants(catalog: AccessCatalog, person: Pick<PersonAccessRow, 'role' | 'assistant'>): AssistantGrants {
  return assistantOf(person.role, { [person.role]: catalog.assistant[person.role] }, person.assistant);
}

function Preview({ claims, name }: { claims: Claims; name: string }) {
  const t = useTranslator();
  const items = PROJECT_SECTIONS.flatMap((section) => section.items).map((item) => ({ ...item, open: areasOfSegment(item.segment).some((area) => permits({ claims }, area, 'view')) }));
  const open = items.filter((item) => item.open).length;
  return (
    <div className="person-preview">
      <div className="xs muted">{t('people.preview.lede', { name, open, total: items.length })}</div>
      <ul className="person-preview-items">
        {items.map((item) => (
          <li key={item.segment} className={cn(!item.open && 'is-closed')} title={item.open ? undefined : t('people.preview.closed')}>
            <Icon name={item.icon} size={14} />
            {t(item.label)}
          </li>
        ))}
        {permits({ claims }, 'bots', 'view') ? (
          <li>
            <Icon name="bot" size={14} />
            {t('nav.bots')}
          </li>
        ) : null}
        {permits({ claims }, 'products', 'view') ? (
          <li>
            <Icon name="package" size={14} />
            {t('nav.products')}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export function PersonAccess({
  person,
  people,
  catalog,
  me,
  own,
  editable,
  onDirty,
  onSaved,
}: {
  person: PersonAccessRow;
  people: readonly PersonAccessRow[];
  catalog: AccessCatalog;
  me: { id: string; role: Role };
  own: OwnAccess;
  editable: boolean;
  onDirty: (dirty: boolean) => void;
  onSaved: (result: FormResult) => void;
}) {
  const t = useTranslator();
  const saved = useMemo(
    () => ({
      claims: effectiveClaims(catalog, person),
      grants: effectiveGrants(catalog, person),
      projects: Object.fromEntries(catalog.projects.map((project) => [project.slug, person.projects.find((item) => item.slug === project.slug)?.role ?? null])) as ProjectDraft,
    }),
    [catalog, person],
  );
  const [role, setRole] = useState<Role>(person.role);
  const [claims, setClaims] = useState<Claims>(saved.claims);
  const [grants, setGrants] = useState<AssistantGrants>(saved.grants);
  const [projects, setProjects] = useState<ProjectDraft>(saved.projects);
  const [result, setResult] = useState<FormResult | null>(null);
  const [capped, setCapped] = useState<Area[]>([]);
  const [pending, start] = useTransition();
  const base = catalog.roles[role];
  const grantBase = catalog.assistant[role];
  const baselines = [saved.claims, base];
  const locked = !editable || pending;

  const report = (next: { role?: Role; claims?: Claims; grants?: AssistantGrants; projects?: ProjectDraft }) => {
    const state = { role, claims, grants, projects, ...next };
    if (next.role) setRole(next.role);
    if (next.claims) setClaims(next.claims);
    if (next.grants) setGrants(next.grants);
    if (next.projects) setProjects(next.projects);
    setResult(null);
    onDirty(
      state.role !== person.role ||
        AREAS.some((area) => state.claims[area] !== saved.claims[area]) ||
        ASSISTANT_GRANTS.some((grant) => state.grants[grant] !== saved.grants[grant]) ||
        catalog.projects.some((project) => (state.projects[project.slug] ?? null) !== (saved.projects[project.slug] ?? null)),
    );
  };

  const setArea = (areas: readonly Area[], from: Claims) => report({ claims: { ...claims, ...Object.fromEntries(areas.map((area) => [area, from[area]])) } });

  const changeRole = (next: Role) => report({ role: next, claims: rebase(claims, base, catalog.roles[next]), grants: rebase(grants, grantBase, catalog.assistant[next]) });

  const take = (wanted: { role: Role; claims: Claims; grants?: AssistantGrants; projects?: ProjectDraft }) => {
    const nextRole = canAssign(me.role, wanted.role) ? wanted.role : role;
    const limit = [saved.claims, catalog.roles[nextRole]];
    const fitted = capClaims(own.claims, wanted.claims, limit);
    setCapped(fitted.capped);
    report({
      role: nextRole,
      claims: fitted.claims,
      ...(wanted.grants ? { grants: capGrants(own.grants, wanted.grants, [saved.grants, catalog.assistant[nextRole]]) } : {}),
      ...(wanted.projects ? { projects: { ...projects, ...wanted.projects } } : {}),
    });
  };

  const applyAdvice = (advice: CleanAdvice) => take({ role: advice.role, claims: advice.claims, projects: Object.fromEntries(advice.projects.map((project) => [project.slug, project.role])) });

  const discard = () => {
    setCapped([]);
    report({ role: person.role, claims: saved.claims, grants: saved.grants, projects: saved.projects });
  };

  const save = () =>
    start(async () => {
      const done = await saveUserAccessAction(person.id, { role, claims, assistant: grants, projects: catalog.projects.map((project) => ({ slug: project.slug, role: projects[project.slug] ?? null })) });
      if (done && 'ok' in done) onSaved(done);
      else setResult(done);
    });

  const changes = claimChanges(saved.claims, claims);
  const grantChanges = ASSISTANT_GRANTS.filter((grant) => grants[grant] !== saved.grants[grant]);
  const projectChanges = catalog.projects.filter((project) => (projects[project.slug] ?? null) !== (saved.projects[project.slug] ?? null));
  const total = (role === person.role ? 0 : 1) + changes.length + grantChanges.length + projectChanges.length;
  const grantLocked = (grant: (typeof ASSISTANT_GRANTS)[number]) => !grants[grant] && !own.grants[grant] && !saved.grants[grant] && !grantBase[grant];
  const templates = people.filter((item) => item.id !== person.id && item.role !== 'OWNER');

  return (
    <div className="person-access">
      <section className="person-block">
        <header className="person-block-head">
          <h4>{t('people.role.title')}</h4>
          <p className="xs muted">{t('people.role.lede')}</p>
        </header>
        <div className="role-cards" role="radiogroup" aria-label={t('people.role.title')}>
          {ROLES.filter((item) => item !== 'OWNER' || person.role === 'OWNER').map((item) => {
            const allowed = item === role || canAssign(me.role, item);
            return (
              <label key={item} className={cn('role-card', item === role && 'is-on', (!allowed || locked) && 'is-disabled')} title={allowed ? undefined : t('people.role.locked')}>
                <input type="radio" className="sr-only" name={`role-${person.id}`} value={item} checked={item === role} disabled={!allowed || locked} onChange={() => changeRole(item)} />
                <span className="role-card-name">
                  {t(`role.${item}`)}
                  {item === role ? <Icon name="check" size={14} /> : null}
                </span>
                <span className="xs muted">{t(`claims.roleHint.${item}`)}</span>
              </label>
            );
          })}
        </div>
        {editable && templates.length ? (
          <div className="row wrap person-copy">
            <label className="small muted" htmlFor={`copy-${person.id}`}>
              {t('people.copy.label')}
            </label>
            <SelectBox
              id={`copy-${person.id}`}
              className="select select-sm"
              value=""
              disabled={pending}
              onChange={(event) => {
                const source = templates.find((item) => item.id === event.target.value);
                if (source) take({ role: source.role, claims: effectiveClaims(catalog, source), grants: effectiveGrants(catalog, source) });
              }}
            >
              <option value="">{t('people.copy.placeholder')}</option>
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {`${item.name} · ${t(`role.${item.role}`)}`}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        {capped.length ? <Notice tone="warn">{t('people.capped', { areas: capped.map((area) => t(`claims.area.${area}`)).join(', ') })}</Notice> : null}
      </section>

      {editable ? (
        <details className="person-block person-advice">
          <summary>
            <Icon name="assistant" size={15} />
            {t('claims.advice.title')}
          </summary>
          <AdvicePanel userId={person.id} onApply={applyAdvice} />
        </details>
      ) : null}

      <section className="person-block">
        <header className="person-block-head">
          <h4>{t('people.areas.title')}</h4>
          <p className="xs muted">{t('people.areas.lede')}</p>
        </header>
        {AREA_GROUPS.map((group) => {
          const own_ = group.areas.filter((area) => claims[area] !== base[area]);
          return (
            <div key={group.id} className="perm-group" role="group" aria-label={t(`claims.group.${group.id}`)}>
              <div className="perm-group-head">
                <span className="eyebrow">{t(`claims.group.${group.id}`)}</span>
                {own_.length ? <Chip tone="accent">{t('claims.user.overrides', { count: own_.length })}</Chip> : null}
                {own_.length && editable ? (
                  <button type="button" className="link-btn" disabled={pending} onClick={() => setArea(group.areas, base)}>
                    {t('people.resetGroup')}
                  </button>
                ) : null}
              </div>
              {group.areas.map((area) => {
                const differs = claims[area] !== base[area];
                const raised = differs && levelAtLeast(claims[area], base[area]);
                return (
                  <div key={area} className={cn('perm-row', differs && (raised ? 'is-raised' : 'is-lowered'))}>
                    <div className="perm-text">
                      <div className="perm-name">
                        {t(`claims.area.${area}`)}
                        {(CONSOLE_AREAS as readonly Area[]).includes(area) ? <span className="xs faint">{t('claims.consoleWide')}</span> : null}
                        {differs ? (
                          <span className="perm-flag">
                            {raised ? t('people.raised') : t('people.lowered')}
                            {editable ? (
                              <button type="button" className="link-btn" disabled={pending} onClick={() => setArea([area], base)}>
                                {t('people.reset')}
                              </button>
                            ) : null}
                          </span>
                        ) : null}
                      </div>
                      <div className="xs muted">{t(`claims.area.${area}Hint`)}</div>
                    </div>
                    <LevelSteps
                      value={claims[area]}
                      base={base[area]}
                      label={t(`claims.area.${area}`)}
                      disabled={locked}
                      locked={(level) => !levelAllowed(level, area, own.claims, baselines)}
                      onChange={(level) => report({ claims: { ...claims, [area]: level } })}
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
        <p className="xs muted">{t('people.areas.legend')}</p>
      </section>

      <section className="person-block">
        <header className="person-block-head">
          <h4>{t('assistantAccess.user.title')}</h4>
          <p className="xs muted">{person.role === 'OWNER' ? t('assistantAccess.user.fixed') : t('assistantAccess.user.lede')}</p>
        </header>
        <div className="grant-grid">
          {ASSISTANT_GRANTS.map((grant) => (
            <label key={grant} className={cn('grant-item', grants[grant] !== grantBase[grant] && 'is-override', (locked || grantLocked(grant)) && 'is-disabled')} title={grantLocked(grant) ? t('people.level.locked') : t(`assistantAccess.grant.${grant}Hint`)}>
              <input type="checkbox" checked={grants[grant]} disabled={locked || grantLocked(grant)} onChange={(event) => report({ grants: { ...grants, [grant]: event.target.checked } })} />
              <span>{t(`assistantAccess.grant.${grant}`)}</span>
            </label>
          ))}
        </div>
        {editable ? (
          <div className="row wrap">
            <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => report({ grants: capGrants(own.grants, FULL_ACCESS, [saved.grants, grantBase]) })}>
              {t('assistantAccess.user.all')}
            </button>
            {ASSISTANT_GRANTS.some((grant) => grants[grant] !== grantBase[grant]) ? (
              <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => report({ grants: grantBase })}>
                {t('claims.user.clear')}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {catalog.projects.length && person.role !== 'OWNER' ? (
        <section className="person-block">
          <header className="person-block-head">
            <h4>{t('claims.user.projects')}</h4>
            <p className="xs muted">{t('claims.user.projectsHint')}</p>
          </header>
          <div className="access-projects">
            {catalog.projects.map((project) => {
              const current = projects[project.slug] ?? null;
              const stored = saved.projects[project.slug] ?? null;
              const above = stored !== null && stored !== 'NONE' && !canAssign(me.role, stored);
              return (
                <label key={project.slug} className={cn('access-project', current !== stored && 'is-changed')}>
                  <span className="truncate" title={project.name}>
                    {project.name}
                    {project.restricted ? <span className="xs faint"> · {t('claims.user.restricted')}</span> : null}
                  </span>
                  <SelectBox className="select select-sm" value={current ?? ''} disabled={locked || above} onChange={(event) => report({ projects: { ...projects, [project.slug]: (event.target.value || null) as ProjectRole | null } })}>
                    <option value="">{t('members.role.default')}</option>
                    {PROJECT_ROLES.filter((item) => item === 'NONE' || item === current || canAssign(me.role, item)).map((item) => (
                      <option key={item} value={item}>
                        {t(`members.role.${item}`)}
                      </option>
                    ))}
                  </SelectBox>
                </label>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="person-block">
        <header className="person-block-head">
          <h4>{t('people.preview.title', { name: person.name })}</h4>
        </header>
        <Preview claims={claims} name={person.name} />
      </section>

      {editable && (total > 0 || result) ? (
        <div className="save-bar" role="region" aria-label={t('people.bar.title')}>
          <div className="save-bar-text">
            <strong className="small">{t('people.bar.changes', { count: total })}</strong>
            <div className="save-bar-items">
              {role !== person.role ? <span>{t('people.bar.role', { from: t(`role.${person.role}`), to: t(`role.${role}`) })}</span> : null}
              {changes.map((change) => (
                <span key={change.area}>
                  {t(`claims.area.${change.area}`)} <LevelChip level={change.from} /> → <LevelChip level={change.to} />
                </span>
              ))}
              {grantChanges.length ? <span>{t('people.bar.grants', { count: grantChanges.length })}</span> : null}
              {projectChanges.length ? <span>{t('people.bar.projects', { count: projectChanges.length })}</span> : null}
            </div>
            <FormResultLine result={result} />
          </div>
          <div className="row">
            <button type="button" className="btn" disabled={pending} onClick={discard}>
              {t('people.bar.discard')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending || total === 0} onClick={save}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={16} />}
              {t('people.bar.save')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
