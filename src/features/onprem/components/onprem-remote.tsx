'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { can } from '@/core/onprem/access';
import { SERVICE_STATES } from '@/core/onprem/report';
import { placesItself } from '@/core/onprem/tool';
import { compareVersions } from '@/core/onprem/version';
import type { Grant, RemoteStanding } from '@/core/remote/model';
import { AGENT_VERSION, GRANTS } from '@/core/remote/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { InstallationView, OnpremView, ServerView } from '@/services/onprem/view';
import type { RemoteLinkView, RemoteServerView, RemoteServiceView } from '@/services/remote/view';
import { useTranslator } from '@/shared/i18n/provider';
import type { Translator } from '@/shared/i18n/translate';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon, KIND_ICON } from '@/shared/ui/icons';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { ConfirmButton } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { ButtonLink, Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { confirmRemoteAction, endRemoteAction, remoteContainerAction } from '../remote-actions';
import type { Flash, Rights } from './onprem-bits';
import { ToolCommand, useConfirmed, useSince, useWhen } from './onprem-bits';
import { AddResourcesDialog, CommandDialog, ConsoleDialog, RemoteLogDialog } from './remote-dialogs';
import { ScriptDialog } from './script-export';
import { ConnectDialog } from './server-dialogs';

const STANDING_TONE: Record<RemoteStanding, Tone> = { connected: 'ok', away: 'warn', paused: 'info', ended: 'muted', closed: 'muted' };
const DOT: Record<string, string> = { running: 'ok', restarting: 'crit', exited: 'crit', dead: 'crit', missing: 'crit', paused: 'warn', created: 'warn' };

const REFRESH_MS = 10_000;

type Row = [ReactNode, ReactNode];
type Open = { kind: 'add' | 'command' | 'console' | 'log' | 'connect' | 'script'; id: string } | { kind: 'scripts' } | null;

function Grants({ link }: { link: RemoteLinkView | null }) {
  const t = useTranslator();
  return (
    <ul className="op-abilities">
      {GRANTS.map((grant: Grant) => {
        const on = link ? link.allow.includes(grant) : false;
        return (
          <li key={grant} data-on={on}>
            <Icon name={link ? (on ? 'check' : 'x') : 'shield'} size={14} />
            <span>
              <strong>{t(`remote.grant.${grant}`)}</strong>
              <span className="xs muted">{t(`remote.grant.${grant}Hint`)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function HowItWorks({ installation, open, onOpen }: { installation: InstallationView; open: boolean; onOpen: (open: Open) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  return (
    <Panel title={t('remote.how.title')} icon="shield">
      <details className="op-how" open={open}>
        <summary className="small">{t('remote.how.lede')}</summary>
        <div className="stack">
          <ol className="steps op-numbered">
            <li>
              <p className="small">{t('remote.how.script')}</p>
              {allowed('onprem.servers') ? (
                <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'scripts' })}>
                  <Icon name="terminal" size={14} />
                  {t('onprem.script.get')}
                </button>
              ) : null}
            </li>
            <li>
              <p className="small">{t('remote.how.enable')}</p>
              <ToolCommand installation={installation} lines={['access enable']} />
            </li>
            <li>
              <p className="small">{t('remote.how.code')}</p>
            </li>
            <li>
              <p className="small">{t('remote.how.add')}</p>
            </li>
          </ol>
          <h4 className="env-section">{t('remote.how.grants')}</h4>
          <Grants link={null} />
          <p className="xs muted">{t('remote.how.rules')}</p>
        </div>
      </details>
    </Panel>
  );
}

function stateWords(t: Translator, { state, code }: RemoteServiceView): string {
  if (state === 'exited' && code !== null) return t('onprem.service.exitedWith', { code });
  if (state === 'external' || state === 'missing') return t(`remote.service.${state}`);
  const known = SERVICE_STATES.find((item) => item === state);
  return known ? t(`onprem.service.${known}`) : state;
}

function ServiceRow({ projectId, slug, server, link, service, operable, onFlash }: { projectId: string; slug: string; server: RemoteServerView; link: RemoteLinkView; service: RemoteServiceView; operable: boolean; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const confirmed = useConfirmed();
  const title = service.title || service.name;
  const running = service.state === 'running' || service.state === 'restarting';
  const { copies, code } = service;
  const partly = copies !== null && copies.up > 0 && copies.up < copies.total;
  const state = partly || (copies !== null && copies.up > 1) ? t(partly ? 'remote.service.partly' : 'remote.service.copies', copies) : stateWords(t, service);
  const act = async (action: 'restart' | 'stop' | 'start') => {
    await confirmed(remoteContainerAction(projectId, server.id, { service: service.name, action }));
    onFlash({ tone: 'ok', text: t(`remote.saved.${action}`, { service: title, server: server.name }) });
  };
  const button = (action: 'restart' | 'stop' | 'start', icon: IconName) => (
    <ConfirmButton
      key={action}
      label={t(`remote.container.${action}`)}
      title={t(`remote.container.${action}Title`, { service: title, server: server.name })}
      body={t(`remote.container.${action}Body`)}
      confirmLabel={t(`remote.container.${action}`)}
      icon={icon}
      small
      variant={action === 'stop' ? 'danger' : 'default'}
      onConfirm={() => act(action)}
    />
  );
  return (
    <li>
      <span className={`dot ${partly ? 'warn' : service.state === 'exited' && code === 0 ? 'idle' : (DOT[service.state] ?? 'idle')}`} />
      <ResourceMark kind={service.suggestion.kind} variant={service.suggestion.engine ?? service.suggestion.framework} size={15} />
      <div className="grow op-remote-name">
        <strong className="break">{title}</strong>
        <span className="xs muted break">{[service.suggestion.label ?? t(`kind.${service.resource?.kind ?? service.suggestion.kind}`), service.container, state].filter(Boolean).join(' · ')}</span>
      </div>
      {service.resource ? (
        <Link className="chip accent" href={`/p/${slug}/resources/${service.resource.id}`}>
          <Icon name="link" size={11} />
          {service.resource.name}
        </Link>
      ) : link.missing.includes(service.name) ? (
        <Chip>{t('remote.service.notAdded')}</Chip>
      ) : null}
      {operable && service.container ? <div className="row op-remote-acts">{running ? [button('restart', 'refresh'), button('stop', 'stop')] : button('start', 'play')}</div> : null}
    </li>
  );
}

function LinkFacts({ link }: { link: RemoteLinkView }) {
  const t = useTranslator();
  const format = useFormat();
  const since = useSince();
  const when = useWhen();
  const { machine } = link;
  const rows: Row[] = [
    ...(link.since !== null ? ([[t('remote.fact.since'), <span key="since" title={when(link.since)}>{since(link.since)}</span>]] as Row[]) : link.lastSeenAt !== null ? ([[t('remote.fact.seen'), <span key="seen" title={when(link.lastSeenAt)}>{since(link.lastSeenAt)}</span>]] as Row[]) : []),
    [t('remote.fact.until'), link.until === null ? t('remote.fact.noEnd') : when(link.until)],
    ...(link.address ? ([[t('remote.fact.address'), <span key="address" className="mono">{link.address}</span>]] as Row[]) : []),
    ...(link.confirmedAt !== null ? ([[t('remote.fact.confirmed'), t('remote.fact.confirmedBy', { name: link.confirmedBy ?? '', at: when(link.confirmedAt) })]] as Row[]) : []),
    ...(machine.os ? ([[t('onprem.server.system'), [machine.os, machine.arch, machine.cores === null ? '' : t('remote.fact.cores', { count: machine.cores }), machine.memory === null ? '' : format.bytes(machine.memory)].filter(Boolean).join(' · ')]] as Row[]) : []),
    ...(link.agent ? ([[t('remote.fact.agent'), <span key="agent" className="mono">{link.agent}</span>]] as Row[]) : []),
  ];
  return <Kv items={rows} />;
}

function Waiting({ projectId, server, link, onFlash }: { projectId: string; server: RemoteServerView; link: RemoteLinkView & { code: string }; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const confirmed = useConfirmed();
  return (
    <div className="op-code">
      <p className="small">{t('remote.code.body')}</p>
      <output className="op-code-value mono">{link.code}</output>
      <p className="xs muted">{t('remote.code.differs')}</p>
      {allowed('onprem.remote.connect') ? (
        <div>
          <ConfirmButton
            label={t('remote.code.confirm')}
            title={t('remote.code.confirmTitle', { server: server.name })}
            body={
              <div className="stack">
                <p>{t('remote.code.confirmBody')}</p>
                <output className="op-code-value mono">{link.code}</output>
              </div>
            }
            confirmLabel={t('remote.code.same')}
            icon="check"
            variant="primary"
            onConfirm={async () => {
              await confirmed(confirmRemoteAction(projectId, server.id, link.code));
              onFlash({ tone: 'ok', text: t('remote.saved.confirmed') });
            }}
          />
        </div>
      ) : (
        <p className="small muted">{t('remote.code.ask')}</p>
      )}
    </div>
  );
}

function EndButton({ projectId, server, onFlash }: { projectId: string; server: RemoteServerView; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const confirmed = useConfirmed();
  return (
    <ConfirmButton
      label={t('remote.end')}
      title={t('remote.endTitle', { server: server.name })}
      body={t('remote.endBody')}
      confirmLabel={t('remote.end')}
      icon="x"
      small
      variant="danger"
      onConfirm={async () => {
        await confirmed(endRemoteAction(projectId, server.id));
        onFlash({ tone: 'ok', text: t('remote.saved.ended') });
      }}
    />
  );
}

function OpenLink({ data, installation, server, known, link, onOpen, onFlash }: { data: OnpremView; installation: InstallationView; server: RemoteServerView; known: ServerView[]; link: RemoteLinkView; onOpen: (open: Open) => void; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const now = useNow();
  const when = useWhen();
  const live = link.standing === 'connected';
  const has = (grant: Grant) => link.allow.includes(grant);
  const consoleOpen = link.console !== null && link.console > now;
  const missing = link.missing.length;
  const silent = !live && !link.allow.length;
  const services = [...link.services].sort((a, b) => Number(a.type === 'app') - Number(b.type === 'app') || a.name.localeCompare(b.name));
  return (
    <>
      {link.problem ? <Notice tone="warn">{link.problem}</Notice> : null}
      {link.standing === 'paused' || link.standing === 'ended' || link.standing === 'away' ? <Notice tone={link.standing === 'away' ? 'warn' : 'info'}>{t(`remote.standing.${link.standing}Hint`)}</Notice> : null}
      {live && link.agent && compareVersions(link.agent, AGENT_VERSION) < 0 ? (
        <Notice>
          <div className="row wrap op-remote-add">
            <span className="grow">{t('remote.older', { version: link.agent, current: AGENT_VERSION })}</span>
            {allowed('onprem.servers') ? (
              <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'script', id: server.id })}>
                <Icon name="terminal" size={14} />
                {t('onprem.script.get')}
              </button>
            ) : null}
          </div>
        </Notice>
      ) : null}
      {live && consoleOpen ? <Notice tone="warn">{t('remote.console.open', { at: when(link.console as number) })}</Notice> : null}
      {missing && allowed('onprem.remote.resources') && allowed('resources.manage') && has('observe') ? (
        <Notice>
          <div className="row wrap op-remote-add">
            <span className="grow">{t('remote.add.lede', { count: missing })}</span>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpen({ kind: 'add', id: server.id })}>
              <Icon name="plus" size={14} />
              {t('remote.add.open')}
            </button>
          </div>
        </Notice>
      ) : null}
      <div className="op-remote-body" data-single={silent || undefined}>
        {silent ? null : (
          <section>
            <h4 className="env-section">{t('remote.services', { count: link.services.length })}</h4>
            {services.length || link.machineResource ? (
              <ul className="op-remote-services">
                {link.machineResource ? (
                  <li>
                    <span className={`dot ${live ? 'ok' : 'idle'}`} />
                    <Icon name={KIND_ICON.machine} size={15} />
                    <div className="grow op-remote-name">
                      <strong className="break">{link.machine.name || server.name}</strong>
                      <span className="xs muted">{t('kind.machine')}</span>
                    </div>
                    <Link className="chip accent" href={`/p/${data.project.slug}/resources/${link.machineResource.id}`}>
                      <Icon name="link" size={11} />
                      {link.machineResource.name}
                    </Link>
                  </li>
                ) : null}
                {services.map((service) => (
                  <ServiceRow key={service.name} projectId={data.project.id} slug={data.project.slug} server={server} link={link} service={service} operable={live && allowed('onprem.remote.containers') && has('operate')} onFlash={onFlash} />
                ))}
              </ul>
            ) : (
              <p className="small muted">{t(has('observe') ? 'remote.services.none' : 'remote.services.closed')}</p>
            )}
          </section>
        )}
        <section>
          {silent ? null : (
            <>
              <h4 className="env-section">{t('remote.allowed')}</h4>
              <Grants link={link} />
            </>
          )}
          <details className="env-details">
            <summary>{t('remote.change.title')}</summary>
            <div className="stack">
              <p className="small muted">{t('remote.change.body')}</p>
              <ToolCommand installation={installation} servers={known} lines={['access']} />
            </div>
          </details>
          <h4 className="env-section">{t('remote.facts')}</h4>
          <LinkFacts link={link} />
        </section>
      </div>
      <footer className="op-server-foot">
        {live && allowed('onprem.remote.commands') && has('commands') && link.commands.length ? (
          <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'command', id: server.id })}>
            <Icon name="play" size={14} />
            {t('remote.command.open')}
          </button>
        ) : null}
        {live && allowed('onprem.remote.console') && consoleOpen ? (
          <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'console', id: server.id })}>
            <Icon name="terminal" size={14} />
            {t('remote.console.title')}
          </button>
        ) : null}
        {has('settings') ? (
          <ButtonLink href={`/p/${data.project.slug}/environments`} icon="layers" small>
            {t('remote.settings.open')}
          </ButtonLink>
        ) : null}
        {live ? (
          <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'log', id: server.id })}>
            <Icon name="list" size={14} />
            {t('remote.log.open')}
          </button>
        ) : null}
        {allowed('onprem.remote.connect') ? <EndButton projectId={data.project.id} server={server} onFlash={onFlash} /> : null}
      </footer>
    </>
  );
}

function Closed({ installation, server, known, link, onOpen }: { installation: InstallationView; server: RemoteServerView; known: ServerView[]; link: RemoteLinkView | null; onOpen: (open: Open) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const when = useWhen();
  const older = server.connected && known.some(({ facts }) => facts.tool !== '' && !placesItself(facts.tool));
  return (
    <div className="stack">
      {link?.endedAt ? <p className="small">{link.endedBy ? t('remote.closed.by', { name: link.endedBy, at: when(link.endedAt) }) : t('remote.closed.customer', { at: when(link.endedAt) })}</p> : null}
      <p className="small muted">{t(!server.connected ? 'remote.none.connect' : older ? 'remote.none.older' : link?.endedAt ? 'remote.closed.again' : 'remote.none.body')}</p>
      {server.connected && !older ? <ToolCommand installation={installation} servers={known} lines={['access enable']} /> : null}
      {allowed('onprem.servers') && (!server.connected || older) ? (
        <div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpen({ kind: older ? 'script' : 'connect', id: server.id })}>
            <Icon name={older ? 'terminal' : 'link'} size={14} />
            {t(older ? 'onprem.script.get' : 'onprem.server.connect')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ServerSection({ data, installation, server, onOpen, onFlash }: { data: OnpremView; installation: InstallationView; server: RemoteServerView; onOpen: (open: Open) => void; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const { link } = server;
  const known = installation.servers.filter((item) => item.id === server.id);
  const waiting = link?.code ? { ...link, code: link.code } : null;
  const standing = link && !waiting && link.standing !== 'closed' ? link.standing : null;
  return (
    <article className="panel op-server op-remote" data-link={waiting ? 'waiting' : standing === 'connected' ? 'connected' : standing === 'away' ? 'silent' : undefined}>
      <header className="op-server-head">
        <span className="env-target-mark">
          <Icon name="server" size={18} />
        </span>
        <div className="grow">
          <h3 className="break">{server.name}</h3>
          <div className="row wrap">
            {waiting ? <Chip tone="info">{t('remote.standing.waiting')}</Chip> : <Chip tone={standing ? STANDING_TONE[standing] : 'muted'}>{t(`remote.standing.${standing ?? (link ? 'closed' : 'none')}`)}</Chip>}
            {server.role ? <Chip title={t('onprem.server.role')}>{server.role}</Chip> : null}
          </div>
        </div>
      </header>
      {waiting ? <Waiting projectId={data.project.id} server={server} link={waiting} onFlash={onFlash} /> : null}
      {waiting && allowed('onprem.remote.connect') ? (
        <footer className="op-server-foot">
          <EndButton projectId={data.project.id} server={server} onFlash={onFlash} />
        </footer>
      ) : null}
      {link && standing ? <OpenLink data={data} installation={installation} server={server} known={known} link={link} onOpen={onOpen} onFlash={onFlash} /> : null}
      {!link || (!waiting && !standing) ? <Closed installation={installation} server={server} known={known} link={link} onOpen={onOpen} /> : null}
    </article>
  );
}

export function OnpremRemote({ data, installation, servers, rights, onFlash }: { data: OnpremView; installation: InstallationView; servers: RemoteServerView[]; rights: Rights; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const id = open && 'id' in open ? open.id : null;
  const chosen = servers.find((server) => server.id === id) ?? null;
  const own = installation.servers.find((server) => server.id === id) ?? null;
  const link = chosen?.link ?? null;
  const allowed = can(installation.access, 'remote');
  const any = servers.some((server) => server.link && server.link.standing !== 'closed');
  useEffect(() => {
    if (!any) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [any, router]);
  if (!allowed) {
    return (
      <div className="panel">
        <Empty title={t('remote.unavailable.title')} body={t(`remote.unavailable.${installation.access === 'offline' ? 'offline' : 'limited'}`)} />
      </div>
    );
  }
  return (
    <>
      <HowItWorks installation={installation} open={!any} onOpen={setOpen} />
      {servers.length ? (
        servers.map((server) => <ServerSection key={server.id} data={data} installation={installation} server={server} onOpen={setOpen} onFlash={onFlash} />)
      ) : (
        <div className="panel">
          <Empty
            title={t('remote.noServer.title')}
            body={t('remote.noServer.body')}
            action={
              <ButtonLink href={`/p/${data.project.slug}/onprem?tab=servers`} variant="primary" icon="server">
                {t('remote.noServer.open')}
              </ButtonLink>
            }
          />
        </div>
      )}
      {open?.kind === 'connect' && own ? <ConnectDialog data={data} installation={installation} server={own} rights={rights} onClose={close} /> : null}
      {open?.kind === 'scripts' || (open?.kind === 'script' && own) ? <ScriptDialog data={data} installation={installation} server={own} onClose={close} /> : null}
      {open?.kind === 'add' && chosen && link ? (
        <AddResourcesDialog
          projectId={data.project.id}
          server={chosen}
          link={link}
          onClose={close}
          onDone={(count) => {
            close();
            onFlash({ tone: 'ok', text: t('remote.saved.added', { count }) });
          }}
        />
      ) : null}
      {open?.kind === 'command' && chosen && link ? <CommandDialog projectId={data.project.id} server={chosen} commands={link.commands} onClose={close} /> : null}
      {open?.kind === 'console' && chosen && link ? <ConsoleDialog projectId={data.project.id} server={chosen} link={link} onClose={close} /> : null}
      {open?.kind === 'log' && chosen ? <RemoteLogDialog projectId={data.project.id} server={chosen} onClose={close} /> : null}
    </>
  );
}
