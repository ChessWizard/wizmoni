'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { OWN_CHECKS_MOST, isProjectCheck } from '@/core/security/own-check-kinds';
import { useAllowed } from '@/features/access/components/access-provider';
import type { OwnCheckRow } from '@/services/security/own-checks';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import type { ScanActionResult } from '../scan-actions';
import { deleteOwnCheckAction, toggleOwnCheckAction } from '../scan-actions';
import { OwnCheckDialog } from './own-check-dialog';
import { AreaLabel, Outcome, OwaspTag } from './scan-bits';
import type { ScanResourceOption } from './scan-dialog';

const NAMES_SHOWN = 4;

function CheckCard({ projectId, check, names, onEdit, onResult }: { projectId: string; check: OwnCheckRow; names: Record<string, string>; onEdit: () => void; onResult: (result: ScanActionResult) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const allowed = useAllowed();
  const act = (work: () => Promise<ScanActionResult>) => async () => {
    onResult(await work());
    router.refresh();
  };
  const chosen = check.resourceIds.map((id) => names[id]).filter(Boolean);
  const where = isProjectCheck(check) ? t('security.result.project') : chosen.length ? chosen.slice(0, NAMES_SHOWN).join(', ') + (chosen.length > NAMES_SHOWN ? ` +${chosen.length - NAMES_SHOWN}` : '') : t('security.own.everywhere');
  const { last } = check;
  return (
    <li className="sec-profile" data-off={!check.enabled}>
      <div className="stack grow" style={{ gap: 6 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <SeverityChip severity={check.severity} />
          <b className="break">{check.name}</b>
          {check.enabled ? null : <Chip>{t('security.profile.paused')}</Chip>}
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <Chip tone="info">{t(`security.own.kind.${check.kind}`)}</Chip>
          <span className="xs">
            <AreaLabel area={check.area} />
          </span>
          <OwaspTag risk={check.owasp} />
        </div>
        <span className="xs muted">{where}</span>
        <span className="xs muted row wrap" style={{ gap: 6 }}>
          {last ? (
            <>
              {t('security.own.last', { ago: format.ago(last.at) })}
              {last.failed ? <Chip tone="crit">{`${t('scan.state.fail')} ${format.number(last.failed)}`}</Chip> : null}
              {last.passed ? <Chip tone="ok">{`${t('scan.state.pass')} ${format.number(last.passed)}`}</Chip> : null}
              {last.unread ? <Chip tone="warn">{`${t('scan.state.error')} ${format.number(last.unread)}`}</Chip> : null}
            </>
          ) : (
            t('security.own.lastNone')
          )}
        </span>
      </div>
      {allowed('security.scans.manage') ? (
        <div className="row wrap sec-profile-actions">
          <ActionButton small variant="ghost" icon={check.enabled ? 'stop' : 'play'} action={act(() => toggleOwnCheckAction(projectId, check.id, !check.enabled))}>
            {check.enabled ? t('security.profile.pause') : t('security.profile.resume')}
          </ActionButton>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onEdit}>
            <Icon name="edit" size={13} />
            {t('common.edit')}
          </button>
          <ConfirmButton
            small
            variant="ghost"
            icon="trash"
            label={t('common.delete')}
            title={t('security.profile.deleteTitle', { name: check.name })}
            body={t('security.own.deleteBody')}
            confirmLabel={t('common.delete')}
            onConfirm={act(() => deleteOwnCheckAction(projectId, check.id))}
          />
        </div>
      ) : null}
    </li>
  );
}

export function OwnChecksPanel({ projectId, checks, resources }: { projectId: string; checks: OwnCheckRow[]; resources: ScanResourceOption[] }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const [editing, setEditing] = useState<{ check: OwnCheckRow | null } | null>(null);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const names = Object.fromEntries(resources.map((resource) => [resource.id, resource.name]));
  return (
    <Panel
      title={t('security.own.title')}
      icon="edit"
      bodyClassName="stack"
      actions={
        allowed('security.scans.manage') ? (
          <button type="button" className="btn btn-sm" disabled={checks.length >= OWN_CHECKS_MOST} onClick={() => setEditing({ check: null })}>
            <Icon name="plus" size={14} />
            {t('security.own.new')}
          </button>
        ) : null
      }
    >
      <p className="small muted">{t('security.own.lede')}</p>
      <Outcome result={result} />
      {checks.length ? (
        <ul className="sec-profiles">
          {checks.map((check) => (
            <CheckCard key={check.id} projectId={projectId} check={check} names={names} onEdit={() => setEditing({ check })} onResult={setResult} />
          ))}
        </ul>
      ) : (
        <Empty title={t('security.own.empty')} body={t('security.own.emptyBody')} />
      )}
      {editing ? <OwnCheckDialog projectId={projectId} check={editing.check} resources={resources} onClose={() => setEditing(null)} /> : null}
    </Panel>
  );
}
