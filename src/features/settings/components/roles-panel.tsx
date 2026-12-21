'use client';

import { useMemo, useState, useTransition } from 'react';
import type { CleanAdvice } from '@/core/auth/advisor';
import { ADVICE_PROMPT_MAX } from '@/core/auth/advisor';
import type { ProjectRole } from '@/core/auth/access';
import { PROJECT_ROLES } from '@/core/auth/access';
import type { Area, ClaimOverrides, Claims, Level } from '@/core/auth/claims';
import { AREAS, CONSOLE_AREAS, FIXED_ROLES, LEVELS, isEditableRole } from '@/core/auth/claims';
import type { AssistantGrant, AssistantGrants, AssistantOverrides } from '@/core/claude/access';
import { ASSISTANT_GRANTS, FIXED_ASSISTANT_ROLES } from '@/core/claude/access';
import type { Role } from '@/core/auth/roles';
import { ROLES, canAssign } from '@/core/auth/roles';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import { adviseAccessAction, resetAssistantTemplateAction, resetRoleTemplateAction, saveAssistantTemplateAction, saveRoleTemplateAction, saveUserAccessAction } from '../role-actions';
import { FormResultLine } from './form-result';

export interface AccessCatalog {
  roles: Record<Role, Claims>;
  defaults: Record<Role, Claims>;
  assistant: Record<Role, AssistantGrants>;
  assistantDefaults: Record<Role, AssistantGrants>;
  projects: { slug: string; name: string; restricted: boolean }[];
}

export interface AccessUserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  claims: ClaimOverrides;
  assistant: AssistantOverrides;
  projects: { slug: string; role: ProjectRole }[];
}

const LEVEL_TONE: Record<Level, string> = { none: 'lvl-none', view: 'lvl-view', operate: 'lvl-operate', configure: 'lvl-configure' };

function LevelSelect({ value, onChange, disabled, changed, label }: { value: Level; onChange: (level: Level) => void; disabled?: boolean; changed?: boolean; label: string }) {
  const t = useTranslator();
  return (
    <SelectBox className={cn('select select-sm claim-select', LEVEL_TONE[value], changed && 'is-changed')} value={value} disabled={disabled} aria-label={label} onChange={(event) => onChange(event.target.value as Level)}>
      {LEVELS.map((level) => (
        <option key={level} value={level}>
          {t(`claims.level.${level}`)}
        </option>
      ))}
    </SelectBox>
  );
}

function LevelChip({ level }: { level: Level }) {
  const t = useTranslator();
  return <span className={cn('claim-chip', LEVEL_TONE[level])}>{t(`claims.level.${level}`)}</span>;
}

export function RolesPanel({ catalog, me }: { catalog: AccessCatalog; me: { role: Role } }) {
  const t = useTranslator();
  const [drafts, setDrafts] = useState<Record<Role, Claims>>(catalog.roles);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const editable = (role: Role) => isEditableRole(role) && canAssign(me.role, role);
  const dirty = (role: Role) => AREAS.some((area) => drafts[role][area] !== catalog.roles[role][area]);
  const custom = (role: Role) => AREAS.some((area) => catalog.roles[role][area] !== catalog.defaults[role][area]);
  const set = (role: Role, area: Area, level: Level) => setDrafts((current) => ({ ...current, [role]: { ...current[role], [area]: level } }));
  return (
    <Panel title={t('claims.roles.title')} icon="shield">
      <div className="stack-lg">
        <p className="small muted">{t('claims.roles.lede')}</p>
        <div className="table-wrap">
          <table className="table claims-table">
            <thead>
              <tr>
                <th>{t('claims.area')}</th>
                {ROLES.map((role) => (
                  <th key={role}>
                    <div className="stack" style={{ gap: 4 }}>
                      <span>{t(`role.${role}`)}</span>
                      {FIXED_ROLES.includes(role) ? <span className="xs faint">{t('claims.roles.fixed')}</span> : custom(role) ? <Chip tone="accent">{t('claims.roles.custom')}</Chip> : <span className="xs faint">{t('claims.roles.default')}</span>}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {AREAS.map((area) => (
                <tr key={area}>
                  <td>
                    <div style={{ fontWeight: 600 }}>
                      {t(`claims.area.${area}`)}
                      {CONSOLE_AREAS.includes(area) ? <span className="xs faint"> · {t('claims.consoleWide')}</span> : null}
                    </div>
                    <div className="xs faint">{t(`claims.area.${area}Hint`)}</div>
                  </td>
                  {ROLES.map((role) => (
                    <td key={role}>
                      {editable(role) ? (
                        <LevelSelect value={drafts[role][area]} changed={drafts[role][area] !== catalog.defaults[role][area]} label={`${t(`role.${role}`)} · ${t(`claims.area.${area}`)}`} onChange={(level) => set(role, area, level)} disabled={pending} />
                      ) : (
                        <LevelChip level={drafts[role][area]} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td />
                {ROLES.map((role) => (
                  <td key={role}>
                    {editable(role) ? (
                      <div className="stack" style={{ gap: 6 }}>
                        <button type="button" className="btn btn-sm btn-primary" disabled={pending || !dirty(role)} onClick={() => start(async () => setResult(await saveRoleTemplateAction(role, drafts[role])))}>
                          {t('common.save')}
                        </button>
                        {custom(role) ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            disabled={pending}
                            onClick={() =>
                              start(async () => {
                                const done = await resetRoleTemplateAction(role);
                                if (done && 'ok' in done) setDrafts((current) => ({ ...current, [role]: catalog.defaults[role] }));
                                setResult(done);
                              })
                            }
                          >
                            {t('claims.roles.reset')}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
        <FormResultLine result={result} />
        <div className="small muted">{t('claims.roles.levelsHint')}</div>
      </div>
    </Panel>
  );
}

function GrantLabel({ grant }: { grant: AssistantGrant }) {
  const t = useTranslator();
  return (
    <>
      <div style={{ fontWeight: 600 }}>{t(`assistantAccess.grant.${grant}`)}</div>
      <div className="xs faint">{t(`assistantAccess.grant.${grant}Hint`)}</div>
    </>
  );
}

export function AssistantRolesPanel({ catalog, me }: { catalog: AccessCatalog; me: { role: Role } }) {
  const t = useTranslator();
  const [drafts, setDrafts] = useState<Record<Role, AssistantGrants>>(catalog.assistant);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const editable = (role: Role) => !FIXED_ASSISTANT_ROLES.includes(role) && isEditableRole(role) && canAssign(me.role, role);
  const dirty = (role: Role) => ASSISTANT_GRANTS.some((grant) => drafts[role][grant] !== catalog.assistant[role][grant]);
  const custom = (role: Role) => ASSISTANT_GRANTS.some((grant) => catalog.assistant[role][grant] !== catalog.assistantDefaults[role][grant]);
  return (
    <Panel title={t('assistantAccess.roles.title')} icon="assistant">
      <div className="stack-lg">
        <p className="small muted">{t('assistantAccess.roles.lede')}</p>
        <div className="table-wrap">
          <table className="table claims-table assistant-grants">
            <thead>
              <tr>
                <th>{t('assistantAccess.grant')}</th>
                {ROLES.map((role) => (
                  <th key={role}>
                    <div className="stack" style={{ gap: 4 }}>
                      <span>{t(`role.${role}`)}</span>
                      {FIXED_ASSISTANT_ROLES.includes(role) ? <span className="xs faint">{t('assistantAccess.full')}</span> : custom(role) ? <Chip tone="accent">{t('claims.roles.custom')}</Chip> : <span className="xs faint">{t('claims.roles.default')}</span>}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ASSISTANT_GRANTS.map((grant) => (
                <tr key={grant}>
                  <td>
                    <GrantLabel grant={grant} />
                  </td>
                  {ROLES.map((role) => (
                    <td key={role}>
                      <input
                        type="checkbox"
                        className={cn('grant-check', drafts[role][grant] !== catalog.assistantDefaults[role][grant] && 'is-changed')}
                        checked={drafts[role][grant]}
                        disabled={pending || !editable(role)}
                        aria-label={`${t(`role.${role}`)} · ${t(`assistantAccess.grant.${grant}`)}`}
                        onChange={(event) => setDrafts((current) => ({ ...current, [role]: { ...current[role], [grant]: event.target.checked } }))}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td />
                {ROLES.map((role) => (
                  <td key={role}>
                    {editable(role) ? (
                      <div className="stack" style={{ gap: 6 }}>
                        <button type="button" className="btn btn-sm btn-primary" disabled={pending || !dirty(role)} onClick={() => start(async () => setResult(await saveAssistantTemplateAction(role, drafts[role])))}>
                          {t('common.save')}
                        </button>
                        {custom(role) ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            disabled={pending}
                            onClick={() =>
                              start(async () => {
                                const done = await resetAssistantTemplateAction(role);
                                if (done && 'ok' in done) setDrafts((current) => ({ ...current, [role]: catalog.assistantDefaults[role] }));
                                setResult(done);
                              })
                            }
                          >
                            {t('claims.roles.reset')}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
        <FormResultLine result={result} />
        <div className="small muted">{t('assistantAccess.roles.hint')}</div>
      </div>
    </Panel>
  );
}

function AdvicePanel({ userId, onApply }: { userId: string | null; onApply: (advice: CleanAdvice) => void }) {
  const t = useTranslator();
  const [prompt, setPrompt] = useState('');
  const [advice, setAdvice] = useState<{ value: CleanAdvice; model: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="advice-box stack">
      <div className="row" style={{ gap: 8 }}>
        <Icon name="assistant" size={16} />
        <strong>{t('claims.advice.title')}</strong>
      </div>
      <p className="xs muted">{t('claims.advice.lede')}</p>
      <textarea className="input" rows={3} maxLength={ADVICE_PROMPT_MAX} value={prompt} placeholder={t('claims.advice.placeholder')} onChange={(event) => setPrompt(event.target.value)} />
      <div className="row wrap">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={pending || prompt.trim().length < 8}
          onClick={() =>
            start(async () => {
              setError(null);
              const done = await adviseAccessAction(userId, prompt);
              if ('error' in done) {
                setAdvice(null);
                setError(done.error);
              } else setAdvice({ value: done.advice, model: done.model });
            })
          }
        >
          <Icon name="zap" size={14} />
          {pending ? t('claims.advice.thinking') : t('claims.advice.ask')}
        </button>
      </div>
      {error ? <Notice tone="crit">{error.includes('.') && !error.includes(' ') ? t(error as never) : error}</Notice> : null}
      {advice ? (
        <div className="stack advice-result">
          <div className="small">{advice.value.summary}</div>
          <div className="row wrap">
            <Chip tone="accent">{t(`role.${advice.value.role}`)}</Chip>
            <span className="xs faint">{advice.model}</span>
          </div>
          {advice.value.changes.length ? (
            <ul className="advice-list">
              {advice.value.changes.map((change) => (
                <li key={change.area}>
                  <strong>{t(`claims.area.${change.area}`)}</strong> → <LevelChip level={change.level} /> <span className="xs muted">{change.reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="xs muted">{t('claims.advice.noChanges')}</div>
          )}
          {advice.value.projects.length ? (
            <ul className="advice-list">
              {advice.value.projects.map((project) => (
                <li key={project.slug}>
                  <strong>{project.slug}</strong> → {t(`members.role.${project.role}`)} <span className="xs muted">{project.reason}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="row wrap">
            <button type="button" className="btn btn-sm" onClick={() => onApply(advice.value)}>
              {t('claims.advice.apply')}
            </button>
            <span className="xs muted">{t('claims.advice.applyHint')}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function UserAccessDialog({ user, catalog, me, open, onClose }: { user: AccessUserRow; catalog: AccessCatalog; me: { role: Role }; open: boolean; onClose: () => void }) {
  const t = useTranslator();
  const initialClaims = useMemo(() => ({ ...catalog.roles[user.role], ...user.claims }), [catalog, user]);
  const [role, setRole] = useState<Role>(user.role);
  const [claims, setClaims] = useState<Claims>(initialClaims);
  const [grants, setGrants] = useState<AssistantGrants>(() => ({ ...catalog.assistant[user.role], ...user.assistant }));
  const [projects, setProjects] = useState<Record<string, ProjectRole | ''>>(() => Object.fromEntries(user.projects.map((project) => [project.slug, project.role])));
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const base = catalog.roles[role];
  const fixed = FIXED_ROLES.includes(role);
  const assignable = ROLES.filter((item) => item !== 'OWNER' && canAssign(me.role, item));
  const changeRole = (next: Role) => {
    const overrides = AREAS.filter((area) => claims[area] !== catalog.roles[role][area]);
    const fresh = { ...catalog.roles[next] };
    for (const area of overrides) fresh[area] = claims[area];
    const grantOverrides = ASSISTANT_GRANTS.filter((grant) => grants[grant] !== catalog.assistant[role][grant]);
    const freshGrants = { ...catalog.assistant[next] };
    for (const grant of grantOverrides) freshGrants[grant] = grants[grant];
    setRole(next);
    setClaims(FIXED_ROLES.includes(next) ? catalog.roles[next] : fresh);
    setGrants(FIXED_ASSISTANT_ROLES.includes(next) ? catalog.assistant[next] : freshGrants);
  };
  const grantBase = catalog.assistant[role];
  const grantsFixed = FIXED_ASSISTANT_ROLES.includes(role);
  const grantOverrides = ASSISTANT_GRANTS.filter((grant) => grants[grant] !== grantBase[grant]);
  const overrides = AREAS.filter((area) => claims[area] !== base[area]);
  const apply = (advice: CleanAdvice) => {
    setRole(advice.role);
    setClaims(advice.claims);
    setProjects((current) => ({ ...current, ...Object.fromEntries(advice.projects.map((project) => [project.slug, project.role])) }));
  };
  const save = () =>
    start(async () => {
      const done = await saveUserAccessAction(user.id, {
        role,
        claims: fixed ? null : claims,
        assistant: grantsFixed ? null : grants,
        projects: catalog.projects.map((project) => ({ slug: project.slug, role: projects[project.slug] || null })),
      });
      setResult(done);
      if (done && 'ok' in done) onClose();
    });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={t('claims.user.title', { name: user.name })}
      footer={
        <div className="row wrap" style={{ justifyContent: 'flex-end', width: '100%' }}>
          <FormResultLine result={result} />
          <button type="button" className="btn" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={pending}>
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="access-dialog">
        <div className="stack-lg">
          <div className="field">
            <label htmlFor="access-role">{t('users.role')}</label>
            <SelectBox id="access-role" className="select" value={role} onChange={(event) => changeRole(event.target.value as Role)} disabled={pending}>
              {assignable.map((item) => (
                <option key={item} value={item}>
                  {t(`role.${item}`)}
                </option>
              ))}
            </SelectBox>
            <div className="xs faint">{t(`claims.roleHint.${role}`)}</div>
          </div>
          {fixed ? <Notice tone="info">{t('claims.user.fixed')}</Notice> : null}
          <div className="table-wrap">
            <table className="table claims-table">
              <thead>
                <tr>
                  <th>{t('claims.area')}</th>
                  <th>{t('claims.user.roleDefault')}</th>
                  <th>{t('claims.user.effective')}</th>
                </tr>
              </thead>
              <tbody>
                {AREAS.map((area) => (
                  <tr key={area} className={cn(claims[area] !== base[area] && 'is-override')}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{t(`claims.area.${area}`)}</div>
                      <div className="xs faint">{t(`claims.area.${area}Hint`)}</div>
                    </td>
                    <td>
                      <LevelChip level={base[area]} />
                    </td>
                    <td>
                      {fixed ? (
                        <LevelChip level={claims[area]} />
                      ) : (
                        <LevelSelect value={claims[area]} changed={claims[area] !== base[area]} label={t(`claims.area.${area}`)} disabled={pending} onChange={(level) => setClaims((current) => ({ ...current, [area]: level }))} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row wrap">
            <span className="small muted">{t('claims.user.overrides', { count: overrides.length })}</span>
            {overrides.length && !fixed ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setClaims(base)} disabled={pending}>
                {t('claims.user.clear')}
              </button>
            ) : null}
          </div>
          <div className="stack">
            <strong className="small">{t('assistantAccess.user.title')}</strong>
            <div className="xs muted">{grantsFixed ? t('assistantAccess.user.fixed') : t('assistantAccess.user.lede')}</div>
            <div className="grant-grid">
              {ASSISTANT_GRANTS.map((grant) => (
                <label key={grant} className={cn('grant-item', grants[grant] !== grantBase[grant] && 'is-override')} title={t(`assistantAccess.grant.${grant}Hint`)}>
                  <input type="checkbox" checked={grants[grant]} disabled={pending || grantsFixed} onChange={(event) => setGrants((current) => ({ ...current, [grant]: event.target.checked }))} />
                  <span>{t(`assistantAccess.grant.${grant}`)}</span>
                </label>
              ))}
            </div>
            {!grantsFixed ? (
              <div className="row wrap">
                <span className="xs muted">{t('assistantAccess.user.overrides', { count: grantOverrides.length })}</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setGrants(ASSISTANT_GRANTS.reduce((all, grant) => ({ ...all, [grant]: true }), {} as AssistantGrants))} disabled={pending}>
                  {t('assistantAccess.user.all')}
                </button>
                {grantOverrides.length ? (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setGrants(grantBase)} disabled={pending}>
                    {t('claims.user.clear')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          {catalog.projects.length ? (
            <div className="stack">
              <strong className="small">{t('claims.user.projects')}</strong>
              <div className="xs muted">{t('claims.user.projectsHint')}</div>
              <div className="access-projects">
                {catalog.projects.map((project) => (
                  <label key={project.slug} className="access-project">
                    <span>
                      {project.name}
                      {project.restricted ? <span className="xs faint"> · {t('claims.user.restricted')}</span> : null}
                    </span>
                    <SelectBox className="select select-sm" value={projects[project.slug] ?? ''} disabled={pending} onChange={(event) => setProjects((current) => ({ ...current, [project.slug]: event.target.value as ProjectRole | '' }))}>
                      <option value="">{t('members.role.default')}</option>
                      {PROJECT_ROLES.filter((item) => item === 'NONE' || canAssign(me.role, item as Role)).map((item) => (
                        <option key={item} value={item}>
                          {t(`members.role.${item}`)}
                        </option>
                      ))}
                    </SelectBox>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>
        <AdvicePanel userId={user.id} onApply={apply} />
      </div>
    </Modal>
  );
}

