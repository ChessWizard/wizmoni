'use client';

import { useState } from 'react';
import { CODE_HOURS } from '@/core/onprem/model';
import type { InstallationView, OnpremView, ServerView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, DialogButtons, Modal, Segmented } from '@/shared/ui/interactive';
import { ButtonLink, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { connectServerAction, imageLoginAction, importReportAction, saveServerAction } from '../actions';
import type { Flash, Rights } from './onprem-bits';
import { Problem, useRun, useWhen } from './onprem-bits';

export const folderOf = (installation: InstallationView) => `/opt/${installation.product.slug}`;
const quoted = (text: string) => (/^[A-Za-z0-9._-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`);

export function setupCommands(data: OnpremView, installation: InstallationView, server: string | null): string {
  const file = `${installation.product.slug}-setup.tar`;
  return [`tar -xf ${file} ${data.tool.name}`, `sudo sh ${data.tool.name} setup ${file} --app ${folderOf(installation)}${server ? ` --server ${quoted(server)}` : ''}`].join('\n');
}

export function ServerDialog({ data, installation, server, onClose, onDone }: { data: OnpremView; installation: InstallationView; server: ServerView | null; onClose: () => void; onDone: (flash: Flash, id: string) => void }) {
  const t = useTranslator();
  const last = installation.servers.reduce((most, item) => Math.max(most, item.position), 0);
  const [draft, setDraft] = useState({ name: server?.name ?? '', role: server?.role ?? '', position: String(server?.position ?? (installation.servers.length ? last + 1 : 0)), version: server?.version ?? '' });
  const { pending, failure, run } = useRun();
  const set = (change: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...change }));
  return (
    <Modal open onClose={onClose} title={t(server ? 'onprem.server.editTitle' : 'onprem.server.addTitle', { name: server?.name ?? '' })} footer={<DialogButtons form="op-server" onCancel={onClose} pending={pending} disabled={!draft.name.trim()} icon="check" label={t('common.save')} />}>
      <form
        id="op-server"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => saveServerAction(data.project.id, server?.id ?? null, { name: draft.name, role: draft.role, position: Number(draft.position || 0), version: server?.connected ? '' : draft.version }),
            (outcome) => onDone({ tone: 'ok', text: t('form.saved') }, outcome.id),
          );
        }}
      >
        <div className="field">
          <label htmlFor="op-server-name">{t('onprem.server.name')}</label>
          <input id="op-server-name" className="input" required maxLength={80} value={draft.name} placeholder="app-1" autoComplete="off" spellCheck={false} onChange={(event) => set({ name: event.target.value })} />
          <span className="xs muted">{t('onprem.server.nameHint')}</span>
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="op-server-role">{t('onprem.server.role')}</label>
            <input id="op-server-role" className="input mono" maxLength={40} value={draft.role} placeholder="app" autoComplete="off" spellCheck={false} onChange={(event) => set({ role: event.target.value })} />
            <span className="xs muted">{t('onprem.server.roleHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="op-server-position">{t('onprem.server.position')}</label>
            <input id="op-server-position" className="input" type="number" min={0} max={999} value={draft.position} onChange={(event) => set({ position: event.target.value })} />
            <span className="xs muted">{t('onprem.server.positionHint')}</span>
          </div>
          {server?.connected ? null : (
            <div className="field full">
              <label htmlFor="op-server-version">{t('onprem.server.version')}</label>
              <input id="op-server-version" className="input mono" maxLength={60} value={draft.version} placeholder="1.5.0" autoComplete="off" spellCheck={false} onChange={(event) => set({ version: event.target.value })} />
              <span className="xs muted">{t(installation.access === 'connected' ? 'onprem.server.versionHintConnected' : 'onprem.server.versionHint')}</span>
            </div>
          )}
        </div>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

function TimerStep({ data, installation }: { data: OnpremView; installation: InstallationView }) {
  const t = useTranslator();
  return (
    <>
      <p className="small">{t(installation.mode === 'managed' ? 'onprem.connect.timerManaged' : 'onprem.connect.timer')}</p>
      <CommandBlock command={`sudo sh ${data.tool.name} timer on${installation.mode === 'managed' ? `\nsudo sh ${data.tool.name} allow-managed yes` : ''}`} />
    </>
  );
}

function ConnectSteps({ data, installation, code }: { data: OnpremView; installation: InstallationView; code: string }) {
  const t = useTranslator();
  const keys = installation.product.releaseKeys.map((key) => ` --key ${key}`).join('');
  return (
    <ol className="steps op-numbered">
      <li>
        <p className="small">{t('onprem.connect.download', { folder: folderOf(installation) })}</p>
        <CommandBlock command={`cd ${folderOf(installation)}\ncurl -fsSLO ${data.address}/api/onprem/tool/${data.tool.name}`} />
      </li>
      {data.tool.sha256 ? (
        <li>
          <p className="small">{t('onprem.connect.verify')}</p>
          <CommandBlock command={`echo "${data.tool.sha256}  ${data.tool.name}" | sha256sum -c`} />
        </li>
      ) : null}
      <li>
        <p className="small">{t(keys ? 'onprem.connect.enrollKey' : 'onprem.connect.enroll')}</p>
        <CommandBlock command={`sudo sh ${data.tool.name} enroll ${data.address} ${code}${keys}`} />
      </li>
      <li>
        <TimerStep data={data} installation={installation} />
      </li>
    </ol>
  );
}

const HOUR_CHOICES = CODE_HOURS.map(String) as ('24' | '72' | '168')[];

export function ConnectDialog({ data, installation, server, rights, onClose }: { data: OnpremView; installation: InstallationView; server: ServerView; rights: Rights; onClose: () => void }) {
  const t = useTranslator();
  const when = useWhen();
  const [again] = useState(server.connected);
  const [hours, setHours] = useState<'24' | '72' | '168'>('24');
  const [issued, setIssued] = useState<{ code: string; expiresAt: number; before: number | null } | null>(null);
  const { pending, failure, run } = useRun();
  const arrived = issued !== null && server.connected && server.connectedAt !== issued.before;
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t(again ? 'onprem.connect.titleAgain' : 'onprem.connect.title', { server: server.name })}
      footer={
        issued || !data.address ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => connectServerAction(data.project.id, server.id, Number(hours)), (outcome) => setIssued({ ...outcome, before: server.connectedAt }))}>
              <Icon name={pending ? 'refresh' : 'key'} size={14} className={pending ? 'spin' : undefined} />
              {t('onprem.connect.create')}
            </button>
          </>
        )
      }
    >
      <div className="stack">
        {!data.address ? (
          <Notice tone="warn">
            <div className="row spread wrap">
              <span>{t('onprem.connect.noAddress')}</span>
              {rights.productSetup ? (
                <ButtonLink href={`/products/${installation.product.id}?tab=settings`} small>
                  {t('onprem.connect.openSettings')}
                </ButtonLink>
              ) : null}
            </div>
          </Notice>
        ) : issued ? (
          <>
            {arrived ? (
              <>
                <Notice tone="ok">{t('onprem.connect.arrived', { server: server.name })}</Notice>
                <div>
                  <TimerStep data={data} installation={installation} />
                </div>
              </>
            ) : (
              <>
                <p className="row small">
                  <Icon name="refresh" size={14} className="spin" />
                  {t('onprem.connect.waiting', { at: when(issued.expiresAt) })}
                </p>
                <ConnectSteps data={data} installation={installation} code={issued.code} />
                <p className="xs muted">{t('onprem.connect.once')}</p>
              </>
            )}
          </>
        ) : (
          <>
            <p className="small">{t('onprem.connect.body', { address: data.address })}</p>
            {server.connected ? <Notice tone="warn">{t('onprem.connect.again')}</Notice> : null}
            <div className="field">
              <span className="label">{t('onprem.connect.valid')}</span>
              <Segmented value={hours} onChange={setHours} options={HOUR_CHOICES.map((value) => ({ value, label: t(`onprem.connect.hours.${value}`) }))} />
            </div>
          </>
        )}
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}

export function ReportDialog({ data, installation, onClose, onDone }: { data: OnpremView; installation: InstallationView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [serverId, setServerId] = useState('');
  const { pending, failure, run } = useRun();
  const read = async (picked: File | undefined) => setFile(picked ? { name: picked.name, text: picked.size > 200_000 ? '' : await picked.text() } : null);
  return (
    <Modal open onClose={onClose} title={t('onprem.report.title')} footer={<DialogButtons form="op-report" onCancel={onClose} pending={pending} disabled={!file} icon="upload" label={t('onprem.report.import')} />}>
      <form
        id="op-report"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          if (file)
            run(
              () => importReportAction(data.project.id, file.text, serverId || null).then((outcome) => outcome ?? { ok: '' }),
              (outcome) => onDone({ tone: 'ok', text: t('onprem.saved.report', { detail: 'detail' in outcome ? (outcome.detail ?? '') : '' }) }),
            );
        }}
      >
        <p className="small muted">{t('onprem.report.body')}</p>
        <CommandBlock command={`sudo sh ${data.tool.name} report`} />
        <div className="field">
          <label htmlFor="op-report-file">{t('onprem.report.file')}</label>
          <input id="op-report-file" className="input" type="file" accept=".json,application/json" required onChange={(event) => void read(event.target.files?.[0])} />
        </div>
        <div className="field">
          <label htmlFor="op-report-server">{t('onprem.report.server')}</label>
          <SelectBox id="op-report-server" className="select" value={serverId} onChange={(event) => setServerId(event.target.value)}>
            <option value="">{t('onprem.report.fromFile')}</option>
            {installation.servers.map((server) => (
              <option key={server.id} value={server.id}>
                {server.name}
              </option>
            ))}
          </SelectBox>
        </div>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

export function ImageLoginDialog({ data, installation, onClose }: { data: OnpremView; installation: InstallationView; onClose: () => void }) {
  const t = useTranslator();
  const when = useWhen();
  const [login, setLogin] = useState<{ host: string; username: string; token: string; expiresAt: string | null } | null>(null);
  const { pending, failure, run } = useRun();
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t('onprem.images.title')}
      footer={
        login ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => imageLoginAction(data.project.id), setLogin)}>
              <Icon name={pending ? 'refresh' : 'key'} size={14} className={pending ? 'spin' : undefined} />
              {t('onprem.images.create')}
            </button>
          </>
        )
      }
    >
      <div className="stack">
        <p className="small muted">{t('onprem.images.body', { customer: installation.customer })}</p>
        {login ? (
          <>
            <Notice tone="warn">{login.expiresAt ? t('onprem.images.until', { at: when(Date.parse(login.expiresAt)) }) : t('onprem.images.once')}</Notice>
            <CommandBlock command={`printf '%s' '${login.token}' | docker login -u ${login.username} --password-stdin https://${login.host}`} />
          </>
        ) : null}
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}
