'use client';

import { useState, useTransition } from 'react';
import type { Area, Claims, Level } from '@/core/auth/claims';
import { AREAS, CONSOLE_AREAS, LEVELS, isEditableRole } from '@/core/auth/claims';
import type { AssistantGrant, AssistantGrants } from '@/core/claude/access';
import { ASSISTANT_GRANTS } from '@/core/claude/access';
import type { Role } from '@/core/auth/roles';
import { ROLES, canAssign } from '@/core/auth/roles';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Chip, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import { resetAssistantTemplateAction, resetRoleTemplateAction, saveAssistantTemplateAction, saveRoleTemplateAction } from '../role-actions';
import { FormResultLine } from './form-result';
import { LEVEL_TONE, LevelChip } from './level-steps';

export interface AccessCatalog {
  roles: Record<Role, Claims>;
  defaults: Record<Role, Claims>;
  assistant: Record<Role, AssistantGrants>;
  assistantDefaults: Record<Role, AssistantGrants>;
  projects: { slug: string; name: string; restricted: boolean }[];
}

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
                      {!isEditableRole(role) ? <span className="xs faint">{t('claims.roles.fixed')}</span> : custom(role) ? <Chip tone="accent">{t('claims.roles.custom')}</Chip> : <span className="xs faint">{t('claims.roles.default')}</span>}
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
