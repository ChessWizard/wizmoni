'use client';

import { useMemo, useState, useTransition } from 'react';
import type { ProjectRole } from '@/core/auth/access';
import { PROJECT_ROLES } from '@/core/auth/access';
import type { CleanAdvice } from '@/core/auth/advisor';
import type { Area, ClaimOverrides, Claims } from '@/core/auth/claims';
import { claimChanges, claimsOf, featureChanges, opensSegment, overridesOn, permits } from '@/core/auth/claims';
import { capClaims, capGrants, rebase, sameClaims } from '@/core/auth/drafts';
import type { Feature } from '@/core/auth/features';
import type { Role } from '@/core/auth/roles';
import { ROLES, canAssign } from '@/core/auth/roles';
import type { AssistantGrants, AssistantOverrides } from '@/core/claude/access';
import { ASSISTANT_GRANTS, FULL_ACCESS, assistantOf } from '@/core/claude/access';
import { ClaimSwitch, ClaimTree } from '@/features/access/components/claim-tree';
import { ProjectClaimsDialog } from '@/features/access/components/project-claims-dialog';
import { PROJECT_SECTIONS } from '@/features/shell/nav';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox, foldText } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import { saveUserAccessAction } from '../role-actions';
import { AdvicePanel } from './advice-panel';
import { FormResultLine } from './form-result';
import { LevelChip } from './level-steps';
import type { AccessCatalog } from './roles-panel';

export interface PersonAccessRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  claims: ClaimOverrides;
  assistant: AssistantOverrides;
  allProjects: boolean;
  projects: { slug: string; role: ProjectRole; claims: ClaimOverrides }[];
}

export interface OwnAccess {
  claims: Claims;
  grants: AssistantGrants;
}

interface ProjectSetting {
  role: ProjectRole | null;
  claims: ClaimOverrides;
}

type ProjectDraft = Record<string, ProjectSetting>;

const UNSET: ProjectSetting = { role: null, claims: {} };

function sameSetting(a: ProjectSetting, b: ProjectSetting): boolean {
  const keys = Object.keys({ ...a.claims, ...b.claims }) as (keyof ClaimOverrides)[];
  return a.role === b.role && keys.every((key) => a.claims[key] === b.claims[key]);
}

export function effectiveClaims(catalog: AccessCatalog, person: Pick<PersonAccessRow, 'role' | 'claims'>): Claims {
  return claimsOf(person.role, { [person.role]: catalog.roles[person.role] }, person.claims);
}

export function effectiveGrants(catalog: AccessCatalog, person: Pick<PersonAccessRow, 'role' | 'assistant'>): AssistantGrants {
  return assistantOf(person.role, { [person.role]: catalog.assistant[person.role] }, person.assistant);
}

function Preview({ claims, name }: { claims: Claims; name: string }) {
  const t = useTranslator();
  const items = PROJECT_SECTIONS.flatMap((section) => section.items).map((item) => ({ ...item, open: opensSegment({ claims }, item.segment) }));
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

function ProjectAccessList({
  person,
  catalog,
  me,
  own,
  role,
  claims,
  allProjects,
  projects,
  saved,
  locked,
  onChange,
}: {
  person: PersonAccessRow;
  catalog: AccessCatalog;
  me: { role: Role };
  own: OwnAccess;
  role: Role;
  claims: Claims;
  allProjects: boolean;
  projects: ProjectDraft;
  saved: ProjectDraft;
  locked: boolean;
  onChange: (next: { allProjects?: boolean; projects?: ProjectDraft }) => void;
}) {
  const t = useTranslator();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const words = foldText(query.trim()).split(/\s+/).filter(Boolean);
  const shown = catalog.projects.filter((project) => words.every((word) => foldText(`${project.name} ${project.slug}`).includes(word)));
  const personal = overridesOn(catalog.roles[role], claims);
  const opened = catalog.projects.filter((project) => {
    const wanted = projects[project.slug]?.role ?? null;
    return wanted ? wanted !== 'NONE' : allProjects && !project.restricted;
  }).length;
  const set = (slug: string, next: ProjectSetting) => onChange({ projects: { ...projects, [slug]: next } });
  const dialog = editing ? catalog.projects.find((project) => project.slug === editing) : undefined;
  const dialogRole = dialog ? (projects[dialog.slug]?.role ?? role) : role;
  return (
    <>
      <div className="access-all">
        <div className="claim-feature-text">
          <strong className="small">{t('people.projects.all')}</strong>
          <HelpTip icon="help" label={t('claims.tree.help', { name: t('people.projects.all') })}>
            {t('people.projects.allHint')}
          </HelpTip>
        </div>
        <ClaimSwitch on={allProjects} label={t('people.projects.all')} disabled={locked} onChange={(on) => onChange({ allProjects: on })} />
      </div>
      <div className="row spread wrap">
        <span className="xs muted">{t('people.projects.count', { open: opened, total: catalog.projects.length })}</span>
        {catalog.projects.length > 8 ? (
          <label className="people-search access-search">
            <Icon name="search" size={15} />
            <span className="sr-only">{t('people.projects.search')}</span>
            <input type="search" value={query} placeholder={t('people.projects.search')} onChange={(event) => setQuery(event.target.value)} />
          </label>
        ) : null}
      </div>
      {opened === 0 ? <Notice tone="warn">{t('people.projects.none')}</Notice> : null}
      <div className="access-projects">
        {shown.map((project) => {
          const current = projects[project.slug] ?? UNSET;
          const stored = saved[project.slug] ?? UNSET;
          const above = stored.role !== null && stored.role !== 'NONE' && !canAssign(me.role, stored.role);
          const byDefault = allProjects && !project.restricted;
          const reachable = current.role ? current.role !== 'NONE' : byDefault;
          const exceptions = Object.keys(current.claims).length;
          return (
            <div key={project.slug} className={cn('access-project', !sameSetting(current, stored) && 'is-changed', !reachable && 'is-closed')}>
              <div className="access-project-name">
                <span className="truncate" title={project.name}>
                  {project.name}
                </span>
                {project.restricted ? <span className="xs faint">{t('claims.user.restricted')}</span> : null}
              </div>
              <div className="access-project-tools">
                <SelectBox className="select select-sm" aria-label={t('people.projects.role', { project: project.name })} value={current.role ?? ''} disabled={locked || above} onChange={(event) => set(project.slug, { role: (event.target.value || null) as ProjectRole | null, claims: event.target.value === 'NONE' ? {} : current.claims })}>
                  <option value="">{byDefault ? t('members.role.default') : t('members.role.NONE')}</option>
                  {PROJECT_ROLES.filter((item) => (item === 'NONE' ? byDefault || current.role === 'NONE' : item === current.role || canAssign(me.role, item))).map((item) => (
                    <option key={item} value={item}>
                      {t(`members.role.${item}`)}
                    </option>
                  ))}
                </SelectBox>
                <button type="button" className={cn('btn btn-sm', exceptions > 0 && 'is-accent')} disabled={!reachable} onClick={() => setEditing(project.slug)}>
                  <Icon name="shield" size={14} />
                  {exceptions ? t('people.exceptions', { count: exceptions }) : t('people.projects.permissions')}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {dialog ? (
        <ProjectClaimsDialog
          title={t('people.projects.dialog', { name: person.name, project: dialog.name })}
          lede={t('people.projects.dialogLede', { role: t(`role.${dialogRole === 'NONE' ? role : dialogRole}`) })}
          base={claimsOf(dialogRole === 'NONE' ? role : dialogRole, catalog.roles, personal, role)}
          value={projects[dialog.slug]?.claims ?? {}}
          own={own.claims}
          disabled={locked}
          confirmLabel={t('people.projects.take')}
          onClose={() => setEditing(null)}
          onSave={(overrides) => {
            set(dialog.slug, { role: projects[dialog.slug]?.role ?? null, claims: overrides });
            setEditing(null);
          }}
        />
      ) : null}
    </>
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
      projects: Object.fromEntries(
        catalog.projects.map((project) => {
          const found = person.projects.find((item) => item.slug === project.slug);
          return [project.slug, found ? { role: found.role, claims: found.claims } : UNSET];
        }),
      ) as ProjectDraft,
    }),
    [catalog, person],
  );
  const [role, setRole] = useState<Role>(person.role);
  const [claims, setClaims] = useState<Claims>(saved.claims);
  const [grants, setGrants] = useState<AssistantGrants>(saved.grants);
  const [projects, setProjects] = useState<ProjectDraft>(saved.projects);
  const [allProjects, setAllProjects] = useState(person.allProjects);
  const [result, setResult] = useState<FormResult | null>(null);
  const [capped, setCapped] = useState<{ areas: Area[]; features: Feature[] } | null>(null);
  const [pending, start] = useTransition();
  const base = catalog.roles[role];
  const grantBase = catalog.assistant[role];
  const baselines = [saved.claims, base];
  const locked = !editable || pending;

  const settingOf = (slug: string, from: ProjectDraft) => from[slug] ?? UNSET;

  const report = (next: { role?: Role; claims?: Claims; grants?: AssistantGrants; projects?: ProjectDraft; allProjects?: boolean }) => {
    const state = { role, claims, grants, projects, allProjects, ...next };
    if (next.role) setRole(next.role);
    if (next.claims) setClaims(next.claims);
    if (next.grants) setGrants(next.grants);
    if (next.projects) setProjects(next.projects);
    if (next.allProjects !== undefined) setAllProjects(next.allProjects);
    setResult(null);
    onDirty(
      state.role !== person.role ||
        state.allProjects !== person.allProjects ||
        !sameClaims(state.claims, saved.claims) ||
        ASSISTANT_GRANTS.some((grant) => state.grants[grant] !== saved.grants[grant]) ||
        catalog.projects.some((project) => !sameSetting(settingOf(project.slug, state.projects), settingOf(project.slug, saved.projects))),
    );
  };

  const changeRole = (next: Role) => report({ role: next, claims: rebase(claims, base, catalog.roles[next]), grants: rebase(grants, grantBase, catalog.assistant[next]) });

  const take = (wanted: { role: Role; claims: Claims; grants?: AssistantGrants; projects?: ProjectDraft; allProjects?: boolean }) => {
    const nextRole = canAssign(me.role, wanted.role) ? wanted.role : role;
    const fitted = capClaims(own.claims, wanted.claims, [saved.claims, catalog.roles[nextRole]]);
    setCapped(fitted.capped.length || fitted.closed.length ? { areas: fitted.capped, features: fitted.closed } : null);
    const personal = overridesOn(catalog.roles[nextRole], fitted.claims);
    const allowedProjects = Object.entries(wanted.projects ?? {}).flatMap(([slug, setting]): [string, ProjectSetting][] => {
      if (setting.role && setting.role !== 'NONE' && !canAssign(me.role, setting.role)) return [];
      const within = claimsOf(setting.role && setting.role !== 'NONE' ? setting.role : nextRole, catalog.roles, personal, nextRole);
      return [[slug, { role: setting.role, claims: overridesOn(within, capClaims(own.claims, { ...within, ...setting.claims }, [within]).claims) }]];
    });
    report({
      role: nextRole,
      claims: fitted.claims,
      ...(wanted.grants ? { grants: capGrants(own.grants, wanted.grants, [saved.grants, catalog.assistant[nextRole]]) } : {}),
      ...(wanted.projects ? { projects: { ...projects, ...Object.fromEntries(allowedProjects) } } : {}),
      ...(wanted.allProjects === undefined ? {} : { allProjects: wanted.allProjects }),
    });
  };

  const applyAdvice = (advice: CleanAdvice) =>
    take({ role: advice.role, claims: advice.claims, projects: Object.fromEntries(advice.projects.map((project) => [project.slug, { role: project.role, claims: settingOf(project.slug, projects).claims }])), ...(advice.allProjects === null ? {} : { allProjects: advice.allProjects }) });

  const discard = () => {
    setCapped(null);
    report({ role: person.role, claims: saved.claims, grants: saved.grants, projects: saved.projects, allProjects: person.allProjects });
  };

  const save = () =>
    start(async () => {
      const done = await saveUserAccessAction(person.id, { role, claims, assistant: grants, allProjects, projects: catalog.projects.map((project) => ({ slug: project.slug, ...settingOf(project.slug, projects) })) });
      if (done && 'ok' in done) onSaved(done);
      else setResult(done);
    });

  const changes = claimChanges(saved.claims, claims);
  const switches = featureChanges(saved.claims, claims).filter((change) => claims[change.feature] !== saved.claims[change.feature]);
  const grantChanges = ASSISTANT_GRANTS.filter((grant) => grants[grant] !== saved.grants[grant]);
  const projectChanges = catalog.projects.filter((project) => !sameSetting(settingOf(project.slug, projects), settingOf(project.slug, saved.projects)));
  const total = (role === person.role ? 0 : 1) + (allProjects === person.allProjects ? 0 : 1) + changes.length + switches.length + grantChanges.length + projectChanges.length;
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
                if (source)
                  take({
                    role: source.role,
                    claims: effectiveClaims(catalog, source),
                    grants: effectiveGrants(catalog, source),
                    allProjects: source.allProjects,
                    projects: Object.fromEntries(catalog.projects.map((project) => [project.slug, source.projects.find((item) => item.slug === project.slug) ?? UNSET])),
                  });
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
        {capped ? <Notice tone="warn">{t('people.capped', { areas: [...capped.areas.map((area) => t(`claims.area.${area}`)), ...capped.features.map((feature) => t(`claims.feature.${feature}`))].join(', ') })}</Notice> : null}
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

      {catalog.projects.length && role !== 'OWNER' ? (
        <section className="person-block">
          <header className="person-block-head">
            <h4>{t('claims.user.projects')}</h4>
            <p className="xs muted">{t('claims.user.projectsHint')}</p>
          </header>
          <ProjectAccessList person={person} catalog={catalog} me={me} own={own} role={role} claims={claims} allProjects={allProjects} projects={projects} saved={saved.projects} locked={locked} onChange={report} />
        </section>
      ) : null}

      <section className="person-block">
        <header className="person-block-head">
          <h4>{t('people.areas.title')}</h4>
          <p className="xs muted">{t('people.areas.lede')}</p>
        </header>
        <ClaimTree claims={claims} base={base} own={own.claims} baselines={baselines} disabled={locked} onChange={(next) => report({ claims: next })} />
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
              {switches.map((change) => (
                <span key={change.feature}>{t(change.open ? 'people.bar.opened' : 'people.bar.closed', { feature: t(`claims.feature.${change.feature}`) })}</span>
              ))}
              {allProjects !== person.allProjects ? <span>{t(allProjects ? 'people.bar.allOn' : 'people.bar.allOff')}</span> : null}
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
