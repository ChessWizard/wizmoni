'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import { CURRENT_AGENT_VERSION, agentHardening, isAgentOnline } from '@/core/agent/protocol';
import { useTranslator } from '@/shared/i18n/provider';
import { BASE_PATH } from '@/shared/lib/base-path';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { cancelPairingAction, openPairingAction, revokeAgentAction } from '../actions';

export interface MachineRow {
  id: string;
  name: string;
  hostname: string | null;
  platform: string | null;
  version: string | null;
  lastSeenAt: number | null;
  createdAt: number;
  claude: { available: boolean; version?: string; email?: string; flags?: string[]; loggedIn?: boolean };
}

function Command({ text }: { text: string }) {
  return (
    <div className="command">
      <pre className="mono">{text}</pre>
      <CopyButton text={text} />
    </div>
  );
}

function PairingSteps({ code, expiresAt, origin, onCancel }: { code: string; expiresAt: number; origin: string; onCancel: () => void }) {
  const t = useTranslator();
  const now = useNow();
  const left = Math.max(0, Math.round((expiresAt - now) / 1000));
  const minutes = Math.floor(left / 60);
  const seconds = String(left % 60).padStart(2, '0');
  return (
    <div className="pairing stack">
      <div className="row spread wrap">
        <div className="stack" style={{ gap: 2 }}>
          <span className="eyebrow">{t('machines.code')}</span>
          <span className="pairing-code mono">{code}</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Chip tone={left > 60 ? 'info' : 'warn'}>{left ? t('machines.expiresIn', { time: `${minutes}:${seconds}` }) : t('machines.expired')}</Chip>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            <Icon name="x" size={14} />
            {t('common.cancel')}
          </button>
        </div>
      </div>
      <ol className="steps">
        <li>
          <span>{t('machines.step.download')}</span>
          <Command text={`curl -fsSL ${origin}/wizmoni-agent.mjs -o wizmoni-agent.mjs`} />
        </li>
        <li>
          <span>{t('machines.step.pair')}</span>
          <Command text={`node wizmoni-agent.mjs pair ${code} --panel ${origin}`} />
        </li>
        <li>
          <span>{t('machines.step.run')}</span>
          <Command text="node ~/.wizmoni-agent/wizmoni-agent.mjs run" />
        </li>
        <li>
          <span>{t('machines.step.service')}</span>
          <Command text="node ~/.wizmoni-agent/wizmoni-agent.mjs service" />
        </li>
      </ol>
      <span className="hint">{t('machines.waiting')}</span>
    </div>
  );
}

function Machine({ machine }: { machine: MachineRow }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const router = useRouter();
  const online = isAgentOnline(machine.lastSeenAt, now);
  const limits = agentHardening(machine.claude.flags);
  return (
    <div className="machine">
      <div className="row spread wrap">
        <div className="row wrap" style={{ gap: 8 }}>
          <Icon name="server" size={16} />
          <b>{machine.name}</b>
          <Chip tone={online ? 'ok' : 'muted'}>{online ? t('machines.online') : t('machines.offline')}</Chip>
          {online && !machine.claude.available ? <Chip tone="warn">{t('machines.noClaude')}</Chip> : null}
          {machine.version && machine.version !== CURRENT_AGENT_VERSION ? <Chip tone="warn">{t('machines.outdated', { version: CURRENT_AGENT_VERSION })}</Chip> : null}
        </div>
        <ConfirmButton
          label={t('machines.remove')}
          icon="trash"
          small
          variant="ghost"
          title={t('machines.remove.title', { name: machine.name })}
          body={t('machines.remove.body')}
          confirmLabel={t('machines.remove')}
          onConfirm={async () => {
            await revokeAgentAction(machine.id);
            router.refresh();
          }}
        />
      </div>
      <div className="xs faint">
        {[machine.hostname, machine.platform, machine.version ? `agent ${machine.version}` : null].filter(Boolean).join(' · ')}
        {' · '}
        {machine.lastSeenAt ? t('machines.seen', { ago: format.ago(machine.lastSeenAt) }) : t('machines.neverSeen')}
      </div>
      {machine.version && machine.version !== CURRENT_AGENT_VERSION ? <Command text="node ~/.wizmoni-agent/wizmoni-agent.mjs update" /> : null}
      <div className="row wrap" style={{ gap: 6 }}>
        {machine.claude.available ? <Chip tone="info">Claude Code {machine.claude.version ?? ''}</Chip> : null}
        {machine.claude.email ? <Chip>{machine.claude.email}</Chip> : null}
        {machine.claude.loggedIn === false || !machine.claude.email ? <Chip tone="warn">{t('machines.notSignedIn')}</Chip> : null}
        <Chip tone={limits.tools ? 'ok' : 'warn'}>{limits.tools ? t('machines.limit.tools') : t('machines.limit.toolsDenied')}</Chip>
        {limits.mcp ? <Chip tone="ok">{t('machines.limit.mcp')}</Chip> : null}
        {limits.safe ? <Chip tone="ok">{t('machines.limit.safe')}</Chip> : null}
      </div>
    </div>
  );
}

/**
 * The signed-in person's own machines. Claude Code there answers for them with their own
 * account; the agent dials out to wizmoni, so the machine needs no open port.
 */
export function MachinesPanel({ machines, pending, panelUrl, canPair }: { machines: MachineRow[]; pending: { expiresAt: number } | null; panelUrl: string | null; canPair: boolean }) {
  const t = useTranslator();
  const router = useRouter();
  const [offer, setOffer] = useState<{ code: string; expiresAt: number; baseline: number } | null>(null);
  const [label, setLabel] = useState('');
  const [busy, start] = useTransition();
  const browserOrigin = useSyncExternalStore(
    () => () => undefined,
    () => `${window.location.origin}${BASE_PATH}`,
    () => '',
  );
  const origin = panelUrl ?? browserOrigin;

  useEffect(() => {
    if (!offer) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [offer, router]);

  const paired = offer !== null && machines.length > offer.baseline;

  return (
    <Panel title={t('machines.title')} icon="server">
      <div className="stack-lg">
        <p className="muted small">{t('machines.lede')}</p>
        {machines.length ? (
          <div className="stack">
            {machines.map((machine) => (
              <Machine key={machine.id} machine={machine} />
            ))}
          </div>
        ) : (
          <Empty title={t('machines.empty.title')} body={t('machines.empty.body')} />
        )}
        {paired ? <div className="notice ok small">{t('machines.paired')}</div> : null}
        {offer && !paired ? (
          <PairingSteps
            code={offer.code}
            expiresAt={offer.expiresAt}
            origin={origin}
            onCancel={() =>
              start(async () => {
                await cancelPairingAction();
                setOffer(null);
              })
            }
          />
        ) : null}
        {canPair && (!offer || paired) ? (
          <div className="row wrap">
            <input className="input" style={{ maxWidth: 240 }} value={label} onChange={(event) => setLabel(event.target.value)} placeholder={t('machines.labelPlaceholder')} aria-label={t('machines.label')} />
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => start(async () => setOffer({ ...(await openPairingAction(label || undefined)), baseline: machines.length }))}>
              <Icon name="plus" size={16} />
              {t('machines.pair')}
            </button>
            {pending && !offer ? <span className="xs faint">{t('machines.pendingElsewhere')}</span> : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
