'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ProjectRole } from '@/core/auth/access';
import { canChangeMember, canGrant, PROJECT_ROLES } from '@/core/auth/access';
import type { Role } from '@/core/auth/roles';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { MemberRow } from '@/services/auth/access';
import type { SecurityResult } from '../actions';
import { setMemberRoleAction, setRestrictedAction } from '../actions';
import { isoDay } from './shared';

export function AccessView({ projectId, meId, myRole, restricted, members, canConfigure }: { projectId: string; meId: string; myRole: Role; restricted: boolean; members: MemberRow[]; canConfigure: boolean }) {
  const t = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<SecurityResult | null>(null);
  const explicit = members.filter((member) => member.projectRole !== null).length;
  const withAccess = members.filter((member) => member.effective !== null && !member.disabled).length;

  const run = (job: () => Promise<SecurityResult>) =>
    start(async () => {
      setResult(await job());
      router.refresh();
    });

  return (
    <div className="stack-lg">
      <Panel title={t('members.title')} icon="users" bodyClassName="stack">
        <p className="small muted">{t('members.lede')}</p>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={restricted} disabled={!canConfigure || pending} onChange={(event) => run(() => setRestrictedAction(projectId, event.target.checked))} />
          <span>{t('members.restrictedLabel')}</span>
        </label>
        <div className="xs faint">{restricted ? t('members.restrictedOn') : t('members.restrictedOffHint')}</div>
        <div className="row wrap" style={{ gap: 8 }}>
          <Chip tone={restricted ? 'accent' : 'muted'}>{restricted ? t('members.mode.restricted') : t('members.mode.open')}</Chip>
          <span className="xs faint">{t('members.counts', { access: withAccess, explicit })}</span>
        </div>
        {result ? <div className={`small ${'error' in result ? 'error-text' : 'ok-text'}`}>{t(('error' in result ? result.error : result.ok) as MessageKey)}</div> : null}
      </Panel>
      <Panel title={t('members.people')} icon="users" bodyClassName="stack">
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('members.col.person')}</th>
                <th>{t('members.col.console')}</th>
                <th>{t('members.col.project')}</th>
                <th>{t('members.col.effective')}</th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const editable = canConfigure && canChangeMember(myRole, meId, member);
                const value = member.projectRole ?? 'default';
                return (
                  <tr key={member.userId}>
                    <td>
                      <div>
                        {member.name} {member.userId === meId ? <span className="xs faint">({t('members.you')})</span> : null}
                      </div>
                      <div className="xs faint">{member.email}</div>
                      {member.since ? <div className="xs faint">{t('members.since', { date: isoDay(member.since), by: member.by ?? '—' })}</div> : null}
                    </td>
                    <td>
                      <Chip tone={member.globalRole === 'OWNER' ? 'accent' : 'muted'}>{t(`role.${member.globalRole}`)}</Chip>
                      {member.disabled ? <Chip tone="warn">{t('members.disabled')}</Chip> : null}
                    </td>
                    <td>
                      <SelectBox
                        className="select"
                        value={value}
                        disabled={!editable || pending}
                        onChange={(event) => {
                          const next = event.target.value === 'default' ? null : (event.target.value as ProjectRole);
                          run(() => setMemberRoleAction(projectId, member.userId, next));
                        }}
                      >
                        <option value="default">{t('members.role.default')}</option>
                        {PROJECT_ROLES.map((role) => (
                          <option key={role} value={role} disabled={!canGrant(myRole, role)}>
                            {t(`members.role.${role}`)}
                          </option>
                        ))}
                      </SelectBox>
                    </td>
                    <td>{member.effective ? <Chip tone={member.effective === 'VIEWER' ? 'muted' : 'info'}>{t(`role.${member.effective}`)}</Chip> : <Chip tone="crit">{t('members.noAccess')}</Chip>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Notice tone="info">{t('members.note')}</Notice>
      </Panel>
    </div>
  );
}
