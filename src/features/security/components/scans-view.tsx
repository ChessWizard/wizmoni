'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, LoadMore } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { OwnCheckRow } from '@/services/security/own-checks';
import type { ScanProfileRow, ScanRunRow } from '@/services/security/scans';
import type { ScanActionResult } from '../scan-actions';
import { deleteProfileAction, loadRunsAction, startProfileAction, toggleProfileAction } from '../scan-actions';
import { ImportDialog } from './import-dialog';
import { OwnChecksPanel } from './own-checks-panel';
import { Outcome, useDynamic } from './scan-bits';
import type { ChannelOption, ScanOptions } from './scan-dialog';
import { ScanDialog } from './scan-dialog';
import { RunTable, RunningScan, ScopeChips } from './scan-parts';

function ProfileCard({ projectId, profile, busy, names, channels, onEdit, onResult }: { projectId: string; profile: ScanProfileRow; busy: boolean; names: Record<string, string>; channels: ChannelOption[]; onEdit: () => void; onResult: (result: ScanActionResult) => void }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const router = useRouter();
  const allowed = useAllowed();
  const name = say(profile.name, undefined, profile.name);
  const act = (work: () => Promise<ScanActionResult>) => async () => {
    onResult(await work());
    router.refresh();
  };
  const told = profile.notify.off ? t('security.profile.silent') : profile.notify.channelIds.length ? channels.filter((channel) => profile.notify.channelIds.includes(channel.id)).map((channel) => channel.name).join(', ') : t('security.profile.allChannels');
  return (
    <li className="sec-profile" data-off={!profile.enabled}>
      <div className="stack grow" style={{ gap: 6 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <b>{name}</b>
          {profile.enabled ? null : <Chip>{t('security.profile.paused')}</Chip>}
        </div>
        <ScopeChips scope={profile.scope} names={names} />
        <div className="xs muted row wrap" style={{ gap: '2px 10px' }}>
          <span className="row" style={{ gap: 4 }}>
            <Icon name="clock" size={12} />
            {profile.enabled && profile.nextRunAt ? t('security.profile.next', { at: format.dateTime(profile.nextRunAt) }) : t('security.profile.noNext')}
          </span>
          <span className="mono">
            {profile.cron} · {profile.timeZone}
          </span>
        </div>
        <div className="xs muted row" style={{ gap: 4 }}>
          <Icon name={profile.notify.off ? 'mute' : 'bell'} size={12} />
          <span>
            {told}
            {profile.notify.off ? '' : ` · ${profile.notify.minSeverity === 'CRIT' ? t('security.scan.onlyCritical') : t('security.scan.andAbove', { severity: t(`severity.${profile.notify.minSeverity}`) })}`}
          </span>
        </div>
        {profile.report.formats.length ? (
          <div className="xs muted row" style={{ gap: 4 }}>
            <Icon name="file" size={12} />
            <span>{`${profile.report.formats.map((item) => t(`files.format.${item}`)).join(', ')} · ${t(`language.${profile.report.language}`)}`}</span>
          </div>
        ) : null}
      </div>
      <div className="row wrap sec-profile-actions">
        {allowed('security.scans.run') ? (
          <ActionButton small icon="play" disabled={busy} action={act(() => startProfileAction(projectId, profile.id))}>
            {t('security.profile.run')}
          </ActionButton>
        ) : null}
        {allowed('security.scans.manage') ? (
          <>
            <ActionButton small variant="ghost" icon={profile.enabled ? 'stop' : 'play'} action={act(() => toggleProfileAction(projectId, profile.id, !profile.enabled))}>
              {profile.enabled ? t('security.profile.pause') : t('security.profile.resume')}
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
              title={t('security.profile.deleteTitle', { name })}
              body={t('security.profile.deleteBody')}
              confirmLabel={t('common.delete')}
              onConfirm={act(() => deleteProfileAction(projectId, profile.id))}
            />
          </>
        ) : null}
      </div>
    </li>
  );
}

export function ScansView({ projectId, slug, profiles, profileId, runs, running, options, own }: { projectId: string; slug: string; profiles: ScanProfileRow[]; profileId: string | null; runs: PageOf<ScanRunRow>; running: ScanRunRow | null; options: ScanOptions; own: OwnCheckRow[] }) {
  const t = useTranslator();
  const say = useDynamic();
  const allowed = useAllowed();
  const router = useRouter();
  const [dialog, setDialog] = useState<{ mode: 'profile' | 'once'; profile: ScanProfileRow | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const names = Object.fromEntries(options.resources.map((resource) => [resource.id, resource.name]));
  return (
    <div className="stack-lg">
      <AutoRefresh when={running !== null} everyMs={3000} />
      {running ? <RunningScan projectId={projectId} slug={slug} run={running} /> : null}
      <Panel
        title={t('security.profiles.title')}
        icon="shield"
        bodyClassName="stack"
        actions={
          <>
            {allowed('security.scans.run') ? (
              <button type="button" className="btn btn-sm" disabled={running !== null} onClick={() => setDialog({ mode: 'once', profile: null })}>
                <Icon name="play" size={14} />
                {t('security.scan.once')}
              </button>
            ) : null}
            {allowed('security.scans.manage') ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setDialog({ mode: 'profile', profile: null })}>
                <Icon name="plus" size={14} />
                {t('security.profile.new')}
              </button>
            ) : null}
          </>
        }
      >
        <p className="small muted">{t('security.profiles.lede')}</p>
        <Outcome result={result} />
        {profiles.length ? (
          <ul className="sec-profiles">
            {profiles.map((profile) => (
              <ProfileCard key={profile.id} projectId={projectId} profile={profile} busy={running !== null} names={names} channels={options.channels} onEdit={() => setDialog({ mode: 'profile', profile })} onResult={setResult} />
            ))}
          </ul>
        ) : (
          <Empty title={t('security.profiles.empty')} body={t('security.profiles.emptyBody')} />
        )}
      </Panel>
      <OwnChecksPanel projectId={projectId} checks={own} resources={options.resources} />
      <Panel
        title={t('security.runs.title')}
        icon="logs"
        actions={
          <>
            {allowed('security.scans.manage') ? (
              <button type="button" className="btn btn-sm" onClick={() => setImporting(true)}>
                <Icon name="upload" size={14} />
                {t('security.import.open')}
              </button>
            ) : null}
            {profiles.length > 1 ? (
              <SelectBox className="select sec-filter" aria-label={t('security.runs.profile')} value={profileId ?? ''} onChange={(event) => router.push(`/p/${slug}/security?tab=scans${event.target.value ? `&profile=${event.target.value}` : ''}`, { scroll: false })}>
                <option value="">{t('security.runs.allProfiles')}</option>
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {say(profile.name, undefined, profile.name)}
                  </option>
                ))}
              </SelectBox>
            ) : null}
          </>
        }
      >
        <RunLog key={profileId ?? 'all'} projectId={projectId} slug={slug} first={runs} profileId={profileId} />
      </Panel>
      {dialog ? <ScanDialog projectId={projectId} mode={dialog.mode} initial={dialog.profile} options={options} onClose={() => setDialog(null)} /> : null}
      {importing ? <ImportDialog projectId={projectId} slug={slug} resources={options.resources} onClose={() => setImporting(false)} /> : null}
    </div>
  );
}

function RunLog({ projectId, slug, first, profileId }: { projectId: string; slug: string; first: PageOf<ScanRunRow>; profileId: string | null }) {
  const t = useTranslator();
  const { items, next, loadMore, pending, error } = usePaged(first, (cursor) => loadRunsAction(projectId, cursor, profileId));
  if (!items.length) return <Empty title={t('security.runs.empty')} body={t('security.runs.emptyBody')} />;
  return (
    <>
      <RunTable slug={slug} rows={items} />
      <LoadMore shown={items.length} next={next} pending={pending} error={error} onMore={loadMore} />
    </>
  );
}
