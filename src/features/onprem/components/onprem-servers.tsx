'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { can } from '@/core/onprem/access';
import { SILENT_AFTER_MS } from '@/core/onprem/attention';
import { registryCloud } from '@/core/onprem/model';
import type { ServiceReport } from '@/core/onprem/report';
import { troubled } from '@/core/onprem/report';
import { isOlderScript, likelyPlace, scriptPath, setupCommand } from '@/core/onprem/tool';
import { useAllowed } from '@/features/access/components/access-provider';
import type { InstallationView, OnpremView, ServerView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { ButtonLink, Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { acceptMachineAction, disconnectServerAction, removeServerAction } from '../actions';
import type { Flash, Rights } from './onprem-bits';
import { DownloadButton, useConfirmed, useSince, useWhen } from './onprem-bits';
import { ScriptDialog } from './script-export';
import { ConnectDialog, ImageLoginDialog, ReportDialog, ServerDialog } from './server-dialogs';

type Row = [ReactNode, ReactNode];
type Link = 'connected' | 'silent' | 'waiting' | 'revoked' | 'none' | 'reported' | 'typed';
const LINK_TONE: Record<Link, Tone> = { connected: 'ok', silent: 'warn', waiting: 'info', revoked: 'muted', none: 'muted', reported: 'info', typed: 'muted' };

function linkOf(server: ServerView, reports: boolean, now: number): Link {
  if (server.connected) return server.lastSeenAt !== null && now - server.lastSeenAt > SILENT_AFTER_MS ? 'silent' : 'connected';
  if (!reports) return server.lastSeenAt === null ? 'typed' : 'reported';
  if (server.codeExpiresAt !== null && server.codeExpiresAt > now) return 'waiting';
  return server.revokedAt === null ? 'none' : 'revoked';
}

const HEALTH_DOT: Record<ServiceReport['health'], string> = { healthy: 'ok', unhealthy: 'crit', starting: 'warn', none: 'idle' };

function Services({ services }: { services: ServiceReport[] }) {
  const t = useTranslator();
  const sick = new Set(troubled(services));
  const sorted = [...services].sort((a, b) => Number(sick.has(b)) - Number(sick.has(a)) || a.name.localeCompare(b.name));
  if (!services.length) return null;
  return (
    <details className="env-details" open={sick.size > 0 && sick.size < 6}>
      <summary>{sick.size ? t('onprem.server.servicesSick', { count: services.length, sick: sick.size }) : t('onprem.server.services', { count: services.length })}</summary>
      <ul className="op-services">
        {sorted.map((service) => (
          <li key={service.name}>
            <span className={`dot ${sick.has(service) ? 'crit' : service.state === 'running' ? (service.health === 'none' ? 'ok' : HEALTH_DOT[service.health]) : 'idle'}`} />
            <span className="grow small break">{service.name}</span>
            <span className="xs muted">{service.state === 'running' && service.health !== 'none' ? t(`onprem.health.${service.health}`) : service.state === 'exited' && service.code !== null ? t('onprem.service.exitedWith', { code: service.code }) : t(`onprem.service.${service.state}`)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ServerCard({ data, installation, server, onOpen, onFlash }: { data: OnpremView; installation: InstallationView; server: ServerView; onOpen: (open: Open) => void; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const since = useSince();
  const when = useWhen();
  const now = useNow();
  const confirmed = useConfirmed();
  const reports = can(installation.access, 'reports');
  const link = linkOf(server, reports, now);
  const { facts } = server;
  const mb = 1024 * 1024;
  const rows: Row[] = [
    [t('onprem.server.version'), server.version ? <span key="version" className="mono">{server.version}</span> : t('onprem.tile.unknown')],
    [t('onprem.tile.licence'), server.licence ? <span key="licence" className="row wrap"><code>{server.licence}</code>{server.licenceCurrent ? null : <Chip tone="warn">{t('onprem.server.oldLicence')}</Chip>}</span> : t(server.lastSeenAt ? 'onprem.server.noLicence' : 'onprem.tile.unknown')],
    ...(server.lastSeenAt ? ([[t('onprem.server.lastSeen'), <span key="seen" title={when(server.lastSeenAt)}>{since(server.lastSeenAt)}{server.lastSeenFrom ? ` · ${server.lastSeenFrom}` : ''}</span>]] as Row[]) : []),
    ...(facts.os ? ([[t('onprem.server.system'), [facts.os, facts.arch].filter(Boolean).join(' · ')]] as Row[]) : []),
    ...(facts.docker ? ([['Docker', [facts.docker, facts.compose ? `Compose ${facts.compose}` : ''].filter(Boolean).join(' · ')]] as Row[]) : []),
    ...(facts.diskFreeMb === null ? [] : ([[t('onprem.server.disk'), format.bytes(facts.diskFreeMb * mb)]] as Row[])),
    ...(facts.memoryMb === null ? [] : ([[t('onprem.server.memory'), format.bytes(facts.memoryMb * mb)]] as Row[])),
    ...(facts.answers === null ? [] : ([[t('onprem.server.answers'), <Chip key="answers" tone={facts.answers ? 'ok' : 'crit'}>{t(facts.answers ? 'onprem.server.answersYes' : 'onprem.server.answersNo')}</Chip>]] as Row[])),
    ...(server.machine ? ([[t('onprem.server.machine'), <code key="machine">{server.machine}</code>]] as Row[]) : []),
    ...(facts.tool
      ? ([
          [
            t('onprem.script.open'),
            <span key="script" className="row wrap">
              <span className="break">{[facts.file ? scriptPath({ folder: facts.folder || null, script: facts.file }) : '', facts.tool].filter(Boolean).join(' · ')}</span>
              {data.script && isOlderScript(facts, data.script.version) ? <Chip tone="info">{t('onprem.script.newer', { version: data.script.version })}</Chip> : null}
            </span>,
          ],
        ] as Row[])
      : []),
    ...(reports && server.connected ? ([[t('onprem.server.managed'), t(server.managed ? 'onprem.server.managedYes' : 'onprem.server.managedNo')]] as Row[]) : []),
  ];
  return (
    <article className="panel op-server" data-link={link}>
      <header className="op-server-head">
        <span className="env-target-mark">
          <Icon name="server" size={18} />
        </span>
        <div className="grow">
          <h3 className="break">{server.name}</h3>
          <div className="row wrap">
            <Chip tone={LINK_TONE[link]}>{t(`onprem.link.${link}`)}</Chip>
            {server.role ? <Chip title={t('onprem.server.role')}>{server.role}</Chip> : null}
          </div>
        </div>
        {allowed('onprem.servers') ? (
          <button type="button" className="icon-btn" aria-label={t('common.edit')} title={t('common.edit')} onClick={() => onOpen({ kind: 'edit', id: server.id })}>
            <Icon name="edit" size={15} />
          </button>
        ) : null}
      </header>
      {server.machineBefore ? (
        <Notice tone="warn">
          <div className="stack">
            <span>{t('onprem.server.moved', { before: server.machineBefore, now: server.machine ?? '', at: server.machineAt ? when(server.machineAt) : '' })}</span>
            {allowed('onprem.servers') ? (
              <div>
                <ConfirmButton
                  label={t('onprem.server.accept')}
                  title={t('onprem.server.acceptTitle', { server: server.name })}
                  body={t('onprem.server.acceptBody')}
                  confirmLabel={t('onprem.server.accept')}
                  icon="check"
                  small
                  onConfirm={async () => {
                    await confirmed(acceptMachineAction(data.project.id, server.id));
                    onFlash({ tone: 'ok', text: t('onprem.saved.machine') });
                  }}
                />
              </div>
            ) : null}
          </div>
        </Notice>
      ) : null}
      <Kv items={rows} />
      <Services services={facts.services} />
      <footer className="op-server-foot">
        {allowed('onprem.servers') && reports ? (
          <button type="button" className={server.connected ? 'btn btn-sm' : 'btn btn-sm btn-primary'} onClick={() => onOpen({ kind: 'connect', id: server.id })}>
            <Icon name="link" size={14} />
            {t(server.connected ? 'onprem.server.reconnect' : 'onprem.server.connect')}
          </button>
        ) : null}
        {allowed('onprem.servers') ? (
          <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'script', id: server.id })}>
            <Icon name="terminal" size={14} />
            {t('onprem.script.open')}
          </button>
        ) : null}
        {allowed('onprem.servers') && server.connected ? (
          <ConfirmButton
            label={t('onprem.server.disconnect')}
            title={t('onprem.server.disconnectTitle', { server: server.name })}
            body={t('onprem.server.disconnectBody')}
            confirmLabel={t('onprem.server.disconnect')}
            icon="x"
            small
            variant="danger"
            onConfirm={async () => {
              await confirmed(disconnectServerAction(data.project.id, server.id));
              onFlash({ tone: 'ok', text: t('onprem.saved.disconnected') });
            }}
          />
        ) : null}
        {allowed('onprem.servers.remove') && !server.connected ? (
          <ConfirmButton
            label={t('common.remove')}
            title={t('onprem.server.removeTitle', { server: server.name })}
            body={t('onprem.server.removeBody')}
            confirmLabel={t('common.remove')}
            icon="trash"
            small
            variant="danger"
            onConfirm={async () => {
              await confirmed(removeServerAction(data.project.id, server.id));
              onFlash({ tone: 'ok', text: t('onprem.saved.serverRemoved') });
            }}
          />
        ) : null}
      </footer>
    </article>
  );
}

type Open = { kind: 'add' } | { kind: 'edit' | 'connect' | 'script'; id: string } | { kind: 'scripts' | 'report' | 'images' } | null;

function Prepare({ data, installation }: { data: OnpremView; installation: InstallationView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const { servers } = installation;
  const [name, setName] = useState(servers[0].name);
  const server = servers.length > 1 ? (servers.find((item) => item.name === name)?.name ?? servers[0].name) : null;
  const place = likelyPlace(installation.place, null, servers.map((item) => item.facts));
  const file = `${installation.product.slug}-setup.tar`;
  return (
    <Panel
      title={t('onprem.prepare.title')}
      icon="terminal"
      actions={
        allowed('onprem.download') ? (
          <DownloadButton path={`/api/installations/${installation.id}/package`} name={file} primary>
            {t('onprem.prepare.download')}
          </DownloadButton>
        ) : null
      }
    >
      <div className="stack">
        <p className="small muted">{t('onprem.prepare.body')}</p>
        {server ? (
          <div className="field">
            <label htmlFor="op-prepare-server">{t('onprem.report.server')}</label>
            <SelectBox id="op-prepare-server" className="select" value={server} onChange={(event) => setName(event.target.value)}>
              {servers.map((item) => (
                <option key={item.id} value={item.name}>
                  {item.name}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        <CommandBlock command={setupCommand(place, file, { server, services: installation.place.services })} />
        <div className="row spread wrap">
          <p className="xs muted op-lede">{t('onprem.prepare.place', { path: scriptPath(place) })}</p>
          {allowed('onprem.manage') ? (
            <ButtonLink href={`/p/${data.project.slug}/onprem?tab=settings`} small variant="ghost" icon="settings">
              {t('onprem.prepare.change')}
            </ButtonLink>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

export function OnpremServers({ data, installation, rights, onFlash }: { data: OnpremView; installation: InstallationView; rights: Rights; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const reports = can(installation.access, 'reports');
  const chosen = open && 'id' in open ? (installation.servers.find((server) => server.id === open.id) ?? null) : null;
  const add = allowed('onprem.servers') ? (
    <button type="button" className="btn btn-primary" onClick={() => setOpen({ kind: 'add' })}>
      <Icon name="plus" size={16} />
      {t('onprem.server.add')}
    </button>
  ) : null;
  const limit = installation.licence?.servers ?? null;
  return (
    <>
      <div className="env-tools">
        <p className="small muted op-lede">{t(reports ? 'onprem.servers.connected' : 'onprem.servers.hand')}</p>
        <div className="row wrap">
          {allowed('onprem.servers') && !reports && installation.servers.length ? (
            <button type="button" className="btn" onClick={() => setOpen({ kind: 'report' })}>
              <Icon name="upload" size={15} />
              {t('onprem.report.import')}
            </button>
          ) : null}
          {allowed('onprem.images') && !reports && can(installation.access, 'images') && registryCloud(installation.product.registry) ? (
            <button type="button" className="btn" onClick={() => setOpen({ kind: 'images' })}>
              <Icon name="key" size={15} />
              {t('onprem.images.open')}
            </button>
          ) : null}
          {allowed('onprem.servers') ? (
            <button type="button" className="btn" onClick={() => setOpen({ kind: 'scripts' })}>
              <Icon name="terminal" size={15} />
              {t('onprem.script.get')}
            </button>
          ) : null}
          {installation.servers.length ? add : null}
        </div>
      </div>
      {limit !== null && installation.servers.length > limit ? <Notice tone="warn">{t('onprem.attention.tooManyServers', { count: installation.servers.length, limit })}</Notice> : null}
      {installation.servers.length ? (
        <div className="op-servers">
          {installation.servers.map((server) => (
            <ServerCard key={server.id} data={data} installation={installation} server={server} onOpen={setOpen} onFlash={onFlash} />
          ))}
        </div>
      ) : (
        <div className="panel">
          <Empty title={t('onprem.servers.empty')} body={t(reports ? 'onprem.servers.emptyConnected' : 'onprem.servers.emptyHand')} action={add} />
        </div>
      )}
      {!reports && installation.servers.length ? <Prepare data={data} installation={installation} /> : null}
      {open?.kind === 'add' || (open?.kind === 'edit' && chosen) ? (
        <ServerDialog
          data={data}
          installation={installation}
          server={chosen}
          onClose={close}
          onDone={(flash, id) => {
            onFlash(flash);
            setOpen(open?.kind === 'add' && reports ? { kind: 'connect', id } : null);
          }}
        />
      ) : null}
      {open?.kind === 'connect' && chosen ? <ConnectDialog data={data} installation={installation} server={chosen} rights={rights} onClose={close} /> : null}
      {open?.kind === 'scripts' || (open?.kind === 'script' && chosen) ? <ScriptDialog data={data} installation={installation} server={chosen} onClose={close} /> : null}
      {open?.kind === 'report' ? (
        <ReportDialog
          data={data}
          installation={installation}
          onClose={close}
          onDone={(flash) => {
            setOpen(null);
            onFlash(flash);
          }}
        />
      ) : null}
      {open?.kind === 'images' ? <ImageLoginDialog data={data} installation={installation} onClose={close} /> : null}
    </>
  );
}
