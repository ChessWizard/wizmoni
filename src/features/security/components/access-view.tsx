'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ProjectRole } from '@/core/auth/access';
import { canChangeMember, canGrant, PROJECT_ROLES } from '@/core/auth/access';
import type { ClaimOverrides, Claims } from '@/core/auth/claims';
import { FULL_CLAIMS, claimsOf, isArea } from '@/core/auth/claims';
import { initialsOf } from '@/core/auth/drafts';
import { isFeature } from '@/core/auth/features';
import type { Role } from '@/core/auth/roles';
import { useAllowed } from '@/features/access/components/access-provider';
import { ClaimSwitch } from '@/features/access/components/claim-tree';
import { ProjectClaimsDialog } from '@/features/access/components/project-claims-dialog';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox, foldText } from '@/shared/ui/select-box';
import type { MemberRow } from '@/services/auth/access';
import type { SecurityResult } from '../actions';
import { saveMemberClaimsAction, saveProjectLimitsAction, setMemberRoleAction, setRestrictedAction } from '../actions';
import { isoDay } from './shared';

type Editing = { kind: 'member'; id: string } | { kind: 'limits' } | null;

function ResultText({ result }: { result: SecurityResult | null }) {
  const t = useTranslator();
  if (!result) return null;
  return <div className={`small ${'error' in result ? 'error-text' : 'ok-text'}`}>{t(('error' in result ? result.error : result.ok) as MessageKey)}</div>;
}

export function AccessView({
  projectId,
  meId,
  myRole,
  own,
  roles,
  limits,
  restricted,
  members,
}: {
  projectId: string;
  meId: string;
  myRole: Role;
  own: Claims;
  roles: Record<Role, Claims>;
  limits: ClaimOverrides;
  restricted: boolean;
  members: MemberRow[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<SecurityResult | null>(null);
  const [failed, setFailed] = useState<SecurityResult | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState('');
  const [addRole, setAddRole] = useState<ProjectRole>('VIEWER');
  const canManage = allowed('security.members.manage');
  const inside = members.filter((member) => member.effective !== null || member.projectRole === 'NONE');
  const outside = members.filter((member) => member.effective === null && member.projectRole !== 'NONE' && !member.disabled && canChangeMember(myRole, meId, member));
  const withAccess = members.filter((member) => member.effective !== null && !member.disabled).length;
  const explicit = members.filter((member) => member.projectRole !== null).length;
  const words = foldText(query.trim()).split(/\s+/).filter(Boolean);
  const shown = inside.filter((member) => words.every((word) => foldText(`${member.name} ${member.email}`).includes(word)));
  const limitKeys = Object.keys(limits);
  const edited = editing?.kind === 'member' ? members.find((member) => member.userId === editing.id) : undefined;

  const run = (job: () => Promise<SecurityResult>) =>
    start(async () => {
      setResult(await job());
      router.refresh();
    });

  const save = (job: () => Promise<SecurityResult>) =>
    start(async () => {
      const done = await job();
      if ('error' in done) return setFailed(done);
      setFailed(null);
      setEditing(null);
      setResult(done);
      router.refresh();
    });

  const open = (next: Editing) => {
    setFailed(null);
    setEditing(next);
  };

  return (
    <div className="stack-lg">
      <Panel title={t('members.title')} icon="users" bodyClassName="stack">
        <p className="small muted">{t('members.lede')}</p>
        <div className="access-all">
          <div className="claim-feature-text">
            <strong className="small">{t('members.restrictedLabel')}</strong>
            <HelpTip icon="help" label={t('claims.tree.help', { name: t('members.restrictedLabel') })}>
              {restricted ? t('members.restrictedOn') : t('members.restrictedOffHint')}
            </HelpTip>
          </div>
          <ClaimSwitch on={restricted} label={t('members.restrictedLabel')} disabled={!canManage || pending} onChange={(on) => run(() => setRestrictedAction(projectId, on))} />
        </div>
        <div className="access-all">
          <div className="claim-feature-text">
            <strong className="small">{t('members.limits.title')}</strong>
            <HelpTip icon="help" label={t('claims.tree.help', { name: t('members.limits.title') })}>
              {t('members.limits.lede')}
            </HelpTip>
            {limitKeys.length ? <Chip tone="warn">{t('members.limits.count', { count: limitKeys.length })}</Chip> : <span className="xs faint">{t('members.limits.none')}</span>}
          </div>
          <button type="button" className="btn btn-sm" onClick={() => open({ kind: 'limits' })}>
            <Icon name="shield" size={14} />
            {canManage ? t('members.limits.edit') : t('members.limits.show')}
          </button>
        </div>
        {limitKeys.length ? (
          <div className="row wrap" style={{ gap: 6 }}>
            {limitKeys.map((key) => (
              <Chip key={key}>{isFeature(key) ? `${t(`claims.feature.${key}`)}: ${t(limits[key] === 'on' ? 'claims.switch.on' : 'claims.switch.off')}` : isArea(key) ? `${t(`claims.area.${key}`)}: ${t(`claims.level.${limits[key] ?? 'none'}`)}` : key}</Chip>
            ))}
          </div>
        ) : null}
        <ResultText result={result} />
      </Panel>

      <Panel title={t('members.people')} icon="users" bodyClassName="stack">
        <div className="row spread wrap">
          <span className="xs muted">{t('members.counts', { access: withAccess, explicit })}</span>
          {inside.length > 8 ? (
            <label className="people-search access-search">
              <Icon name="search" size={15} />
              <span className="sr-only">{t('members.search')}</span>
              <input type="search" value={query} placeholder={t('members.search')} onChange={(event) => setQuery(event.target.value)} />
            </label>
          ) : null}
        </div>
        {canManage && outside.length ? (
          <div className="member-add">
            <SelectBox className="select" aria-label={t('members.add.person')} value={adding} disabled={pending} onChange={(event) => setAdding(event.target.value)}>
              <option value="">{t('members.add.person')}</option>
              {outside.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {`${member.name} · ${member.email}`}
                </option>
              ))}
            </SelectBox>
            <SelectBox className="select" aria-label={t('members.col.project')} value={addRole} disabled={pending} onChange={(event) => setAddRole(event.target.value as ProjectRole)}>
              {PROJECT_ROLES.filter((role) => role !== 'NONE' && canGrant(myRole, role)).map((role) => (
                <option key={role} value={role}>
                  {t(`members.role.${role}`)}
                </option>
              ))}
            </SelectBox>
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending || !adding}
              onClick={() => {
                const id = adding;
                setAdding('');
                run(() => setMemberRoleAction(projectId, id, addRole));
              }}
            >
              <Icon name="plus" size={14} />
              {t('members.add')}
            </button>
          </div>
        ) : null}
        {shown.length ? (
          <ul className="member-list">
            {shown.map((member) => {
              const editable = canManage && canChangeMember(myRole, meId, member);
              const byDefault = member.allProjects && !restricted;
              const exceptions = Object.keys(member.own).length;
              return (
                <li key={member.userId} className={cn('member-row', (!member.effective || member.disabled) && 'is-off')}>
                  <span className={cn('person-avatar', `role-${(member.effective ?? member.globalRole).toLowerCase()}`)} aria-hidden="true">
                    {initialsOf(member.name, member.email)}
                  </span>
                  <div className="member-text">
                    <div className="person-row-name">
                      <span className="truncate">{member.name}</span>
                      {member.userId === meId ? <span className="xs faint">{t('members.you')}</span> : null}
                      {member.disabled ? <Chip tone="warn">{t('members.disabled')}</Chip> : null}
                    </div>
                    <span className="xs muted truncate">{member.email}</span>
                    <span className="xs faint">{member.since ? t('members.since', { date: isoDay(member.since), by: member.by ?? '—' }) : t('members.viaConsole', { role: t(`role.${member.globalRole}`) })}</span>
                  </div>
                  <div className="member-tools">
                    {member.globalRole === 'OWNER' ? (
                      <Chip tone="accent">{t('role.OWNER')}</Chip>
                    ) : (
                      <>
                        <SelectBox
                          className="select select-sm"
                          aria-label={t('members.roleOf', { name: member.name })}
                          value={member.projectRole ?? ''}
                          disabled={!editable || pending}
                          onChange={(event) => run(() => setMemberRoleAction(projectId, member.userId, (event.target.value || null) as ProjectRole | null))}
                        >
                          <option value="">{byDefault ? t('members.role.default') : t('members.role.remove')}</option>
                          {PROJECT_ROLES.filter((role) => role !== 'NONE' || byDefault || member.projectRole === 'NONE').map((role) => (
                            <option key={role} value={role} disabled={!canGrant(myRole, role)}>
                              {t(`members.role.${role}`)}
                            </option>
                          ))}
                        </SelectBox>
                        <button type="button" className={cn('btn btn-sm', exceptions > 0 && 'is-accent')} disabled={!member.effective} onClick={() => open({ kind: 'member', id: member.userId })}>
                          <Icon name="shield" size={14} />
                          {exceptions ? t('people.exceptions', { count: exceptions }) : t('people.projects.permissions')}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty title={t('people.none')} />
        )}
        <Notice tone="info">{t('members.note')}</Notice>
      </Panel>

      {edited?.effective ? (
        <ProjectClaimsDialog
          key={edited.userId}
          title={t('members.claims.title', { name: edited.name })}
          lede={t('members.claims.lede', { role: t(`role.${edited.effective}`) })}
          base={claimsOf(edited.effective, roles, edited.claims, edited.globalRole)}
          value={edited.own}
          own={own}
          limits={limits}
          pending={pending}
          disabled={!canManage || !canChangeMember(myRole, meId, edited)}
          result={<ResultText result={failed} />}
          confirmLabel={t('common.save')}
          onClose={() => setEditing(null)}
          onSave={(overrides) => save(() => saveMemberClaimsAction(projectId, edited.userId, overrides))}
        />
      ) : null}
      {editing?.kind === 'limits' ? (
        <ProjectClaimsDialog
          title={t('members.limits.title')}
          lede={t('members.limits.lede')}
          base={FULL_CLAIMS}
          value={limits}
          own={own}
          pending={pending}
          disabled={!canManage}
          result={<ResultText result={failed} />}
          confirmLabel={t('common.save')}
          onClose={() => setEditing(null)}
          onSave={(overrides) => save(() => saveProjectLimitsAction(projectId, overrides))}
        />
      ) : null}
    </div>
  );
}
