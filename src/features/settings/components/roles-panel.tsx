'use client';

import { useState, useTransition } from 'react';
import type { Claims } from '@/core/auth/claims';
import { AREAS, allows, claimChanges, featureChanges, isEditableRole } from '@/core/auth/claims';
import { sameClaims } from '@/core/auth/drafts';
import { featuresOf } from '@/core/auth/features';
import type { AssistantGrant, AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS } from '@/core/claude/access';
import type { Role } from '@/core/auth/roles';
import { ROLES, canAssign } from '@/core/auth/roles';
import { ClaimTree } from '@/features/access/components/claim-tree';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '../actions';
import { resetAssistantTemplateAction, resetRoleTemplateAction, saveAssistantTemplateAction, saveRoleTemplateAction } from '../role-actions';
import { FormResultLine } from './form-result';
import { LevelChip } from './level-steps';

export interface AccessCatalog {
  roles: Record<Role, Claims>;
  defaults: Record<Role, Claims>;
  assistant: Record<Role, AssistantGrants>;
  assistantDefaults: Record<Role, AssistantGrants>;
  projects: { slug: string; name: string; restricted: boolean }[];
}

function RoleMatrix({ drafts }: { drafts: Record<Role, Claims> }) {
  const t = useTranslator();
  return (
    <details className="claims-compare">
      <summary>{t('claims.roles.compare')}</summary>
      <div className="table-wrap">
        <table className="table claims-table">
          <thead>
            <tr>
              <th>{t('claims.area')}</th>
              {ROLES.map((role) => (
                <th key={role}>{t(`role.${role}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {AREAS.map((area) => (
              <tr key={area}>
                <td>
                  <strong>{t(`claims.area.${area}`)}</strong>
                </td>
                {ROLES.map((role) => (
                  <td key={role}>
                    <LevelChip level={drafts[role][area]} />
                    <div className="xs faint">{t('claims.roles.openCount', { open: featuresOf(area).filter((feature) => allows({ claims: drafts[role] }, feature)).length, total: featuresOf(area).length })}</div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function RolesPanel({ catalog, own, me }: { catalog: AccessCatalog; own: Claims; me: { role: Role } }) {
  const t = useTranslator();
  const [drafts, setDrafts] = useState<Record<Role, Claims>>(catalog.roles);
  const [stored, setStored] = useState<Record<Role, Claims>>(catalog.roles);
  const [role, setRole] = useState<Role>('DEVELOPER');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const editable = isEditableRole(role) && canAssign(me.role, role);
  const dirty = !sameClaims(drafts[role], stored[role]);
  const custom = (item: Role) => !sameClaims(stored[item], catalog.defaults[item]);
  const changes = claimChanges(stored[role], drafts[role]);
  const switches = featureChanges(stored[role], drafts[role]).filter((change) => drafts[role][change.feature] !== stored[role][change.feature]);
  const set = (item: Role, claims: Claims) => {
    setResult(null);
    setDrafts((current) => ({ ...current, [item]: claims }));
  };
  return (
    <Panel title={t('claims.roles.title')} icon="shield">
      <div className="stack-lg">
        <p className="small muted">{t('claims.roles.lede')}</p>
        <div className="role-cards" role="radiogroup" aria-label={t('claims.roles.title')}>
          {ROLES.map((item) => (
            <label key={item} className={cn('role-card', item === role && 'is-on')}>
              <input type="radio" className="sr-only" name="role-template" value={item} checked={item === role} onChange={() => setRole(item)} />
              <span className="role-card-name">
                {t(`role.${item}`)}
                {!isEditableRole(item) ? (
                  <span className="xs faint">{t('claims.roles.fixed')}</span>
                ) : !sameClaims(drafts[item], stored[item]) ? (
                  <Chip tone="warn">{t('claims.roles.unsaved')}</Chip>
                ) : custom(item) ? (
                  <Chip tone="accent">{t('claims.roles.custom')}</Chip>
                ) : (
                  <span className="xs faint">{t('claims.roles.default')}</span>
                )}
              </span>
              <span className="xs muted">{t(`claims.roleHint.${item}`)}</span>
            </label>
          ))}
        </div>
        {isEditableRole(role) ? null : <Notice>{t('claims.roles.fixedNote')}</Notice>}
        <ClaimTree key={role} claims={drafts[role]} base={catalog.defaults[role]} own={own} baselines={[stored[role], catalog.defaults[role]]} disabled={!editable || pending} onChange={(next) => set(role, next)} />
        <RoleMatrix drafts={drafts} />
        <div className="small muted">{t('claims.roles.levelsHint')}</div>
        {editable && (dirty || result || custom(role)) ? (
          <div className="save-bar is-inset" role="region" aria-label={t('people.bar.title')}>
            <div className="save-bar-text">
              <strong className="small">{dirty ? t('people.bar.changes', { count: changes.length + switches.length }) : t(`role.${role}`)}</strong>
              <div className="save-bar-items">
                {changes.map((change) => (
                  <span key={change.area}>
                    {t(`claims.area.${change.area}`)} <LevelChip level={change.from} /> → <LevelChip level={change.to} />
                  </span>
                ))}
                {switches.map((change) => (
                  <span key={change.feature}>{t(change.open ? 'people.bar.opened' : 'people.bar.closed', { feature: t(`claims.feature.${change.feature}`) })}</span>
                ))}
              </div>
              <FormResultLine result={result} />
            </div>
            <div className="row">
              {custom(role) ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const done = await resetRoleTemplateAction(role);
                      if (done && 'ok' in done) {
                        setDrafts((current) => ({ ...current, [role]: catalog.defaults[role] }));
                        setStored((current) => ({ ...current, [role]: catalog.defaults[role] }));
                      }
                      setResult(done);
                    })
                  }
                >
                  {t('claims.roles.reset')}
                </button>
              ) : null}
              <button type="button" className="btn" disabled={pending || !dirty} onClick={() => set(role, stored[role])}>
                {t('people.bar.discard')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pending || !dirty}
                onClick={() =>
                  start(async () => {
                    const done = await saveRoleTemplateAction(role, drafts[role]);
                    if (done && 'ok' in done) setStored((current) => ({ ...current, [role]: drafts[role] }));
                    setResult(done);
                  })
                }
              >
                {t('common.save')}
              </button>
            </div>
          </div>
        ) : null}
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
  const editable = (role: Role) => isEditableRole(role) && canAssign(me.role, role);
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
                      {!isEditableRole(role) ? <span className="xs faint">{t('assistantAccess.full')}</span> : custom(role) ? <Chip tone="accent">{t('claims.roles.custom')}</Chip> : <span className="xs faint">{t('claims.roles.default')}</span>}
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
