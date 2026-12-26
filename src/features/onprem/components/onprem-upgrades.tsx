'use client';

import Link from 'next/link';
import { useState } from 'react';
import { can } from '@/core/onprem/access';
import { installWay } from '@/core/onprem/mail';
import { baseName, likelyPlace } from '@/core/onprem/tool';
import type { StepRecord } from '@/core/onprem/upgrade';
import { isOpenUpgrade } from '@/core/onprem/upgrade';
import { useAllowed } from '@/features/access/components/access-provider';
import type { InstallationView, OnpremView, UpgradeView } from '@/services/onprem/view';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';
import type { MailRequest } from '../actions';
import { cancelUpgradeAction } from '../actions';
import { MailDialog } from './mail-dialog';
import type { Flash, Rights } from './onprem-bits';
import { DownloadButton, KindChip, Notes, ReleaseChip, SupportChip, ToolCommand, UpgradeChip, useConfirmed, useSince, useWhen } from './onprem-bits';
import { ApprovalDialog, AskAgainDialog, PlanDialog } from './plan-dialog';

const KNOWN_STEPS: Record<string, MessageKey> = {
  Images: 'onprem.step.images',
  Health: 'onprem.step.health',
  'Going back': 'onprem.step.back',
  'Putting it back': 'onprem.step.undo',
  'Update the files': 'onprem.step.files',
  'Start the new version': 'onprem.step.start',
};
const STEP_ICON: Record<StepRecord['state'], IconName> = { running: 'refresh', done: 'check', failed: 'alert', skipped: 'minus' };
const TURN_ICON: Record<string, IconName> = { waiting: 'clock', running: 'refresh', done: 'check', failed: 'alert', rolledback: 'undo' };

type StepNames = InstallationView['stepNames'];
const stepName = (t: Translator, names: StepNames, name: string) => (Object.hasOwn(KNOWN_STEPS, name) ? t(KNOWN_STEPS[name]) : ((Object.hasOwn(names, name) ? names[name][t.locale] : undefined) ?? name));

function ServerRuns({ upgrade, names }: { upgrade: UpgradeView; names: StepNames }) {
  const t = useTranslator();
  const format = useFormat();
  const over = !isOpenUpgrade(upgrade.state);
  return (
    <ul className="op-runs">
      {upgrade.servers.map((server) => (
        <li key={server.id} data-state={server.state}>
          <div className="row spread">
            <span className="row">
              <Icon name={TURN_ICON[server.state] ?? 'clock'} size={15} className={server.state === 'running' && !over ? 'spin' : undefined} />
              <strong className="small break">{server.name}</strong>
            </span>
            <span className="xs muted">
              {t(over && server.state === 'waiting' ? 'onprem.turn.skipped' : (`onprem.turn.${server.state}` as MessageKey))}
              {server.startedAt && server.endedAt ? ` · ${format.duration((server.endedAt - server.startedAt) / 1000)}` : ''}
            </span>
          </div>
          {server.steps.length ? (
            <ol className="op-steps">
              {server.steps.map((step, index) => (
                <li key={index} data-state={step.state}>
                  <Icon name={STEP_ICON[step.state]} size={12} className={step.state === 'running' ? 'spin' : undefined} />
                  <span className="break">{stepName(t, names, step.name)}</span>
                  <span className="faint">{step.state === 'failed' && step.code !== null ? t('onprem.step.code', { code: step.code }) : step.seconds === null ? '' : step.seconds < 1 ? `< ${format.duration(1)}` : format.duration(step.seconds)}</span>
                </li>
              ))}
            </ol>
          ) : null}
          {server.error ? <p className="xs error-text">{t(`onprem.reason.${server.error}` as MessageKey)}</p> : null}
        </li>
      ))}
    </ul>
  );
}

type Open = { kind: 'plan'; way: 'upgrade' | 'rollback'; version: string } | { kind: 'approve' } | { kind: 'again' } | { kind: 'mail'; request: MailRequest } | null;

function OpenUpgrade({ data, installation, upgrade, onOpen, onFlash }: { data: OnpremView; installation: InstallationView; upgrade: UpgradeView; onOpen: (open: Open) => void; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const when = useWhen();
  const since = useSince();
  const now = useNow();
  const confirmed = useConfirmed();
  return (
    <Panel title={t(upgrade.kind === 'rollback' ? 'onprem.open.titleBack' : 'onprem.open.title', { version: upgrade.to })} icon="rocket" glow actions={<UpgradeChip state={upgrade.state} />}>
      <div className="stack-lg">
        <p className="small">{t(upgrade.state === 'running' ? 'onprem.open.running' : upgrade.state === 'approved' ? (upgrade.startsAt && upgrade.startsAt <= now ? 'onprem.open.approvedNow' : 'onprem.open.approved') : 'onprem.open.planned', { customer: installation.customer, name: upgrade.approvedBy ?? '', start: upgrade.startsAt ? when(upgrade.startsAt) : '', end: upgrade.endsAt ? when(upgrade.endsAt) : '' })}</p>
        <Kv
          items={[
            [t('onprem.open.from'), <span key="from" className="mono">{upgrade.from ?? '—'} → {upgrade.to}</span>],
            ...(upgrade.startsAt ? ([[t('onprem.open.window'), upgrade.endsAt ? `${when(upgrade.startsAt)} – ${when(upgrade.endsAt)}` : when(upgrade.startsAt)]] as [string, string][]) : []),
            ...(upgrade.askedAt && upgrade.state === 'planned' ? ([[t('onprem.open.asked'), since(upgrade.askedAt)]] as [string, string][]) : []),
            ...(upgrade.approvedBy && upgrade.approvedAt ? ([[t('onprem.open.approvedBy'), `${upgrade.approvedBy} · ${when(upgrade.approvedAt)}`]] as [string, string][]) : []),
            ...(upgrade.note ? ([[t('onprem.plan.note'), upgrade.note]] as [string, string][]) : []),
          ]}
        />
        <ServerRuns upgrade={upgrade} names={installation.stepNames} />
        {allowed('onprem.upgrades') ? (
          <div className="row wrap">
            {upgrade.state === 'planned' ? (
              <>
                <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'again' })}>
                  <Icon name="link" size={14} />
                  {t('onprem.open.askAgain')}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'approve' })}>
                  <Icon name="check" size={14} />
                  {t('onprem.open.approve')}
                </button>
              </>
            ) : null}
            <ConfirmButton
              label={t('onprem.open.cancel')}
              title={t('onprem.open.cancelTitle', { version: upgrade.to })}
              body={t(upgrade.state === 'running' ? 'onprem.open.cancelRunning' : 'onprem.open.cancelBody')}
              confirmLabel={t('onprem.open.cancel')}
              icon="x"
              small
              variant="danger"
              onConfirm={async () => {
                await confirmed(cancelUpgradeAction(data.project.id, upgrade.id));
                onFlash({ tone: 'ok', text: t('onprem.saved.cancelled') });
              }}
            />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function VersionPath({ installation }: { installation: InstallationView }) {
  const t = useTranslator();
  const { version, offer } = installation;
  const stops = offer.path.map((stop, index) => ({ version: stop, state: index === 0 ? 'next' : 'later', label: t(index === 0 ? 'onprem.path.next' : index === offer.path.length - 1 ? 'onprem.path.last' : 'onprem.path.then') }));
  return (
    <ol className="op-path" aria-label={t('onprem.path.title')}>
      <li data-state="now">
        <span className="xs muted">{t('onprem.path.installed')}</span>
        <strong className="mono">{version ?? t('onprem.tile.unknown')}</strong>
      </li>
      {stops.map((stop) => (
        <li key={stop.version} data-state={stop.state}>
          <span className="xs muted">{stop.label}</span>
          <strong className="mono">{stop.version}</strong>
        </li>
      ))}
      {offer.newest && offer.newest !== offer.target ? (
        <li data-state="blocked">
          <span className="xs muted">{t('onprem.path.newest')}</span>
          <strong className="mono">{offer.newest}</strong>
        </li>
      ) : null}
    </ol>
  );
}

function PackageSteps({ installation, release, command }: { installation: InstallationView; release: InstallationView['releases'][number]; command: 'install' | 'upgrade' | 'rollback' }) {
  const t = useTranslator();
  const file = `${installation.product.slug}-${release.version}`;
  const script = baseName(likelyPlace(installation.place, null, installation.servers.map((server) => server.facts)).script);
  const packed = release.images > 0 && !can(installation.access, 'images');
  return (
    <ol className="steps op-numbered">
      {packed ? (
        <li>
          <p className="small">{t('onprem.how.pack')}</p>
          <CommandBlock command={`tar -xf ${file}.tar ${script} &&\nsh ${script} pack ${file}.tar`} />
        </li>
      ) : null}
      <li>
        <p className="small">{t(command === 'install' ? 'onprem.how.packageFirst' : 'onprem.how.packageRun')}</p>
        <ToolCommand installation={installation} lines={[`${command} --bundle ${file}${packed ? '-images' : ''}.tar`]} />
      </li>
      {can(installation.access, 'reports') ? null : (
        <li>
          <p className="small">{t('onprem.how.report')}</p>
          <ToolCommand installation={installation} lines={['report']} />
        </li>
      )}
    </ol>
  );
}

function HowTo({ installation, onOpen }: { installation: InstallationView; onOpen: (open: Open) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const { offer } = installation;
  const first = offer.next === null && offer.fresh !== null;
  const version = offer.next ?? offer.fresh;
  const release = installation.releases.find((item) => item.version === version);
  if (!version || !release) return null;
  if (!release.signed) return <Notice tone="warn">{t('onprem.how.unsigned', { version })}</Notice>;
  const way = installWay(installation.access, installation.mode, true);
  const closed = installation.servers.filter((server) => server.connected && !server.managed);
  const order = installation.servers.filter((server) => server.connected).map((server) => server.name);
  const path = `/api/installations/${installation.id}/package?release=${release.id}`;
  return (
    <div className="stack">
      <h4>{t(first ? 'onprem.how.first' : `onprem.how.${way as 'command' | 'managed' | 'package'}`, { version })}</h4>
      {way === 'command' ? (
        <>
          <p className="small muted">{t(first ? 'onprem.how.firstHint' : 'onprem.how.commandHint')}</p>
          <ToolCommand installation={installation} lines={[first ? 'install' : 'upgrade']} />
          {order.length > 1 ? <p className="xs muted">{t('onprem.how.order', { servers: order.join(' → ') })}</p> : null}
        </>
      ) : null}
      {way === 'managed' ? (
        <>
          <p className="small muted">{t('onprem.how.managedHint', { customer: installation.customer })}</p>
          {closed.length ? (
            <Notice tone="warn">
              <div className="stack">
                <span>{t('onprem.how.notAllowed', { servers: closed.map((server) => server.name).join(', ') })}</span>
                <ToolCommand installation={installation} servers={closed} lines={['allow-managed yes']} />
              </div>
            </Notice>
          ) : null}
        </>
      ) : null}
      {way === 'package' ? <PackageSteps installation={installation} release={release} command={first ? 'install' : 'upgrade'} /> : null}
      {allowed('onprem.upgrades') || allowed('onprem.download') || allowed('onprem.mail') ? (
        <div className="row wrap">
          {way === 'managed' && !first && allowed('onprem.upgrades') ? (
            <button type="button" className="btn btn-sm btn-primary" disabled={!order.length || closed.length > 0 || installation.open !== null} onClick={() => onOpen({ kind: 'plan', way: 'upgrade', version })}>
              <Icon name="calendar" size={14} />
              {t('onprem.how.plan')}
            </button>
          ) : null}
          {allowed('onprem.download') ? (
            <DownloadButton path={path} name={`${installation.product.slug}-${version}.tar`} primary={way === 'package'}>
              {t('onprem.how.download')}
            </DownloadButton>
          ) : null}
          {allowed('onprem.mail') ? (
            <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'mail', request: { kind: 'release', releaseId: release.id } })}>
              <Icon name="send" size={14} />
              {t('onprem.how.mail')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Standing({ data, installation, onOpen }: { data: OnpremView; installation: InstallationView; onOpen: (open: Open) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const { offer, back } = installation;
  const nothing = !offer.newest;
  const former = back && !can(installation.access, 'images') ? installation.releases.find((release) => release.version === back && release.signed) : undefined;
  return (
    <Panel title={t('onprem.path.title')} icon="layers" actions={<SupportChip state={installation.support} />}>
      <div className="stack-lg">
        <VersionPath installation={installation} />
        {offer.security ? <Notice tone="crit">{t('onprem.path.security', { version: offer.security })}</Notice> : null}
        {nothing ? <p className="small muted">{t(installation.version ? 'onprem.path.upToDate' : 'onprem.path.noRelease')}</p> : null}
        {offer.blocked && !(offer.blocked === 'version' && offer.fresh) ? (
          <Notice tone="warn">
            <div className="row spread wrap">
              <span>{t(offer.next ? `onprem.path.partly.${offer.blocked}` : `onprem.path.blocked.${offer.blocked}`, { version: offer.newest ?? '', target: offer.target ?? '' })}</span>
              {offer.blocked === 'licence' ? (
                <ButtonLink href={`/p/${data.project.slug}/onprem?tab=licence`} small>
                  {t('onprem.path.openLicence')}
                </ButtonLink>
              ) : null}
            </div>
          </Notice>
        ) : null}
        <HowTo installation={installation} onOpen={onOpen} />
        {back ? (
          <details className="env-details">
            <summary>{t('onprem.back.title', { version: back })}</summary>
            <div className="stack">
              <p className="small muted">{t('onprem.back.body', { version: back, installed: installation.version ?? '' })}</p>
              <ToolCommand installation={installation} lines={['rollback']} />
              {installation.mode === 'managed' && can(installation.access, 'managed') && allowed('onprem.upgrades') ? (
                <div>
                  <button type="button" className="btn btn-sm" disabled={installation.open !== null} onClick={() => onOpen({ kind: 'plan', way: 'rollback', version: back })}>
                    <Icon name="undo" size={14} />
                    {t('onprem.back.plan')}
                  </button>
                </div>
              ) : null}
              {former ? (
                <>
                  <p className="small muted">{t('onprem.back.package', { version: back })}</p>
                  <PackageSteps installation={installation} release={former} command="rollback" />
                  {allowed('onprem.download') ? (
                    <div>
                      <DownloadButton path={`/api/installations/${installation.id}/package?release=${former.id}`} name={`${installation.product.slug}-${back}.tar`}>
                        {t('onprem.how.download')}
                      </DownloadButton>
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          </details>
        ) : null}
      </div>
    </Panel>
  );
}

function Releases({ data, installation, rights, onOpen }: { data: OnpremView; installation: InstallationView; rights: Rights; onOpen: (open: Open) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [all, setAll] = useState(false);
  const shown = all ? installation.releases : installation.releases.slice(0, 8);
  if (!installation.releases.length) return null;
  return (
    <Panel title={t('onprem.releases.title')} icon="package">
      <ul className="op-releases">
        {shown.map((release) => {
          const installed = release.version === installation.version;
          const notes = t.locale === 'tr' ? release.notes.tr || release.notes.en : release.notes.en || release.notes.tr;
          return (
            <li key={release.id} data-on={installed}>
              <div className="op-release-head">
                {rights.products ? (
                  <Link className="mono" href={`/products/${installation.product.id}/releases/${release.id}`}>
                    <strong>{release.version}</strong>
                  </Link>
                ) : (
                  <strong className="mono">{release.version}</strong>
                )}
                <KindChip kind={release.kind} />
                {release.state === 'stable' ? null : <ReleaseChip state={release.state} />}
                {installed ? <Chip tone="ok">{t('onprem.releases.installed')}</Chip> : null}
                {release.newer && !release.covered ? (
                  <Chip tone="warn" title={t('onprem.releases.notCoveredHint')}>
                    {t('onprem.releases.notCovered')}
                  </Chip>
                ) : null}
                {release.requiredStop ? (
                  <Chip tone="info" title={t('products.release.requiredStopHint')}>
                    {t('products.release.requiredStop')}
                  </Chip>
                ) : null}
                {release.signed ? null : <Chip>{t('products.release.unsigned')}</Chip>}
                <span className="xs muted op-release-when">{format.day(release.releasedAt)}</span>
              </div>
              <p className="xs muted">
                {[release.downtimeMin === null ? '' : t('products.release.downtimeOf', { count: release.downtimeMin }), release.deadline ? t('products.release.deadlineOf', { date: format.day(release.deadline) }) : '', release.reversible ? '' : t('products.release.oneWay')].filter(Boolean).join(' · ')}
              </p>
              {notes ? (
                <details className="env-details">
                  <summary>{t('products.release.notes')}</summary>
                  <Notes text={notes} />
                </details>
              ) : null}
              {(allowed('onprem.download') || allowed('onprem.mail')) && release.newer && release.covered && release.signed ? (
                <div className="row wrap">
                  {allowed('onprem.download') ? (
                    <DownloadButton path={`/api/installations/${installation.id}/package?release=${release.id}`} name={`${installation.product.slug}-${release.version}.tar`}>
                      {t('onprem.how.download')}
                    </DownloadButton>
                  ) : null}
                  {allowed('onprem.mail') ? (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpen({ kind: 'mail', request: { kind: 'release', releaseId: release.id } })}>
                      <Icon name="send" size={14} />
                      {t('onprem.how.mail')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {installation.releases.length > shown.length ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(true)}>
          {t('onprem.releases.all', { count: installation.releases.length })}
        </button>
      ) : null}
      <p className="xs muted">{t('onprem.releases.hint', { product: data.installation?.product.name ?? '' })}</p>
    </Panel>
  );
}

function History({ upgrades, names }: { upgrades: UpgradeView[]; names: StepNames }) {
  const t = useTranslator();
  const since = useSince();
  const when = useWhen();
  return (
    <Panel title={t('onprem.history.title')} icon="clock">
      <ul className="op-rows op-history">
        {upgrades.map((upgrade) => (
          <li key={upgrade.id}>
            <UpgradeChip state={upgrade.state} />
            <div className="grow">
              <span className="small break">{t(upgrade.kind === 'rollback' ? 'onprem.history.back' : upgrade.from ? 'onprem.history.line' : 'onprem.history.first', { from: upgrade.from ?? '', to: upgrade.to })}</span>
              <p className="xs muted break">
                {[t(`onprem.origin.${upgrade.mode}`), upgrade.createdBy ? t('onprem.history.by', { name: upgrade.createdBy }) : '', upgrade.approvedBy && upgrade.mode === 'managed' ? t(upgrade.state === 'declined' ? 'onprem.history.declined' : 'onprem.history.approved', { name: upgrade.approvedBy }) : '', upgrade.error ? t(`onprem.reason.${upgrade.error}` as MessageKey) : ''].filter(Boolean).join(' · ')}
              </p>
              {upgrade.servers.some((server) => server.steps.length) ? (
                <details className="env-details">
                  <summary>{t('onprem.history.steps')}</summary>
                  <ServerRuns upgrade={upgrade} names={names} />
                </details>
              ) : null}
            </div>
            <span className="xs muted" title={when(upgrade.endedAt ?? upgrade.createdAt)}>
              {since(upgrade.endedAt ?? upgrade.startedAt ?? upgrade.createdAt)}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function OnpremUpgrades({ data, installation, rights, onFlash }: { data: OnpremView; installation: InstallationView; rights: Rights; onFlash: (flash: Flash) => void }) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const done = (flash: Flash) => {
    setOpen(null);
    onFlash(flash);
  };
  const running = installation.open;
  const past = installation.history.filter((upgrade) => upgrade.id !== running?.id);
  return (
    <>
      {running ? <OpenUpgrade data={data} installation={installation} upgrade={running} onOpen={setOpen} onFlash={onFlash} /> : null}
      <div className="split">
        <div className="stack-lg">
          <Standing data={data} installation={installation} onOpen={setOpen} />
          {past.length ? <History upgrades={past} names={installation.stepNames} /> : null}
        </div>
        <Releases data={data} installation={installation} rights={rights} onOpen={setOpen} />
      </div>
      {open?.kind === 'plan' ? <PlanDialog data={data} installation={installation} kind={open.way} version={open.version} onClose={close} onDone={done} /> : null}
      {open?.kind === 'approve' && running ? <ApprovalDialog data={data} installation={installation} upgrade={running} onClose={close} onDone={done} /> : null}
      {open?.kind === 'again' && running ? <AskAgainDialog data={data} installation={installation} upgrade={running} onClose={close} onDone={done} /> : null}
      {open?.kind === 'mail' ? <MailDialog data={data} request={open.request} onClose={close} onDone={done} /> : null}
    </>
  );
}
