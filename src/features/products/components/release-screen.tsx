'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ReleaseState } from '@/core/onprem/release';
import { releaseMoves } from '@/core/onprem/release';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ReleaseAudience, ReleaseView } from '@/services/onprem/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, Modal } from '@/shared/ui/interactive';
import { Chip, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import type { Flash } from '@/features/onprem/components/onprem-bits';
import { ChannelChip, FlashNote, KindChip, Notes, Problem, ReleaseChip, SupportChip, useConfirmed, useRun, useSince } from '@/features/onprem/components/onprem-bits';
import type { TellOutcome } from '../actions';
import { deleteReleaseAction, moveReleaseAction, tellCustomersAction } from '../actions';
import { ReleaseDialog } from './release-dialogs';

type Fact = [string, ReactNode];

function WithdrawDialog({ release, onClose, onDone }: { release: ReleaseView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [reason, setReason] = useState('');
  const { pending, failure, run } = useRun();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('products.rollout.withdrawTitle', { version: release.version })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={pending || !reason.trim()}
            onClick={() =>
              run(
                () => moveReleaseAction(release.product.id, release.id, 'withdrawn', reason).then((outcome) => outcome ?? { ok: '' }),
                () => onDone({ tone: 'ok', text: t('products.saved.withdrawn') }),
              )
            }
          >
            {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
            {t('products.rollout.withdraw')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('products.rollout.withdrawBody')}</p>
        <div className="field">
          <label htmlFor="release-withdraw">{t('products.rollout.withdrawReason')}</label>
          <textarea id="release-withdraw" className="input" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}

function Rollout({ release, audience, onWithdraw, onFlash }: { release: ReleaseView; audience: ReleaseAudience[]; onWithdraw: () => void; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const confirmed = useConfirmed();
  const moves = releaseMoves(release.state);
  const reach = (to: ReleaseState) => {
    const rows = audience.filter((row) => to === 'stable' || row.channel === 'pilot');
    const customers = rows.filter((row) => row.covered).map((row) => row.customer);
    if (customers.length) return t('products.rollout.reaches', { count: customers.length, customers: customers.slice(0, 12).join(', ') });
    return t(rows.length ? 'products.rollout.reachesNone' : to === 'pilot' ? 'products.rollout.reachesNoPilot' : 'products.audience.empty');
  };
  return (
    <>
      {moves.map((to) => {
        if (to === 'withdrawn')
          return (
            <button key={to} type="button" className="btn btn-danger" onClick={onWithdraw}>
              <Icon name="x" size={15} />
              {t('products.rollout.withdraw')}
            </button>
          );
        return (
          <ConfirmButton
            key={to}
            label={t(`products.rollout.${to as 'pilot' | 'stable'}`)}
            title={t(`products.rollout.${to as 'pilot' | 'stable'}Title`, { version: release.version })}
            body={
              <div className="stack small">
                <p>{t(`products.rollout.${to as 'pilot' | 'stable'}Body`)}</p>
                <p>{reach(to)}</p>
                {release.warnings.length ? <p className="error-text">{t('products.rollout.warned', { count: release.warnings.length })}</p> : null}
              </div>
            }
            confirmLabel={t(`products.rollout.${to as 'pilot' | 'stable'}`)}
            icon={to === 'pilot' ? 'flask' : 'rocket'}
            variant={to === 'stable' || !moves.includes('stable') ? 'primary' : 'default'}
            onConfirm={async () => {
              await confirmed(moveReleaseAction(release.product.id, release.id, to, ''));
              onFlash({ tone: 'ok', text: t(`products.saved.${to as 'pilot' | 'stable'}`) });
            }}
          />
        );
      })}
    </>
  );
}

function TellDialog({ release, rows, onClose, onDone }: { release: ReleaseView; rows: ReleaseAudience[]; onClose: () => void; onDone: (outcome: TellOutcome) => void }) {
  const t = useTranslator();
  const { pending, failure, run } = useRun();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('products.tell.title', { version: release.version })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => tellCustomersAction(release.product.id, release.id, rows.map((row) => row.id)), onDone)}>
            <Icon name={pending ? 'refresh' : 'send'} size={14} className={pending ? 'spin' : undefined} />
            {t('products.tell.send', { count: rows.length })}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('products.tell.body')}</p>
        <ul className="op-rows">
          {rows.map((row) => (
            <li key={row.id}>
              <div className="grow">
                <strong className="small break">{row.customer}</strong>
                <p className="xs muted break">{row.recipients.join(', ')}</p>
              </div>
            </li>
          ))}
        </ul>
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}

function Audience({ release, audience, hidden, mailReady, onFlash }: { release: ReleaseView; audience: ReleaseAudience[]; hidden: number; mailReady: boolean; onFlash: (flash: Flash) => void }) {
  const t = useTranslator();
  const since = useSince();
  const [chosen, setChosen] = useState<string[]>([]);
  const [telling, setTelling] = useState(false);
  const [failed, setFailed] = useState<TellOutcome['failed']>([]);
  const live = release.state === 'pilot' || release.state === 'stable';
  const reachable = (row: ReleaseAudience) => live && mailReady && row.offered && row.mayTell && row.recipients.length > 0;
  const rows = audience.filter((row) => chosen.includes(row.id) && reachable(row));
  const all = audience.filter(reachable);
  return (
    <Panel
      title={t('products.audience.title')}
      icon="users"
      actions={
        all.length ? (
          <>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setChosen(rows.length === all.length ? [] : all.map((row) => row.id))}>
              {t(rows.length === all.length ? 'products.audience.none' : 'products.audience.all')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={!rows.length} onClick={() => setTelling(true)}>
              <Icon name="send" size={14} />
              {t('products.audience.tell')}
            </button>
          </>
        ) : null
      }
    >
      <div className="stack">
        <p className="small muted">{t(live ? 'products.audience.body' : 'products.audience.bodyDraft')}</p>
        {live && !mailReady ? <Notice tone="warn">{t('onprem.mail.noServer')}</Notice> : null}
        {failed.length ? (
          <Notice tone="crit">
            <div className="stack">
              {failed.map((row) => (
                <span key={row.customer}>
                  {row.customer}: {row.error.startsWith('onprem.') || row.error.startsWith('products.') ? t(row.error as MessageKey, { detail: row.customer }) : row.error}
                </span>
              ))}
            </div>
          </Notice>
        ) : null}
        {audience.length ? (
          <ul className="op-rows">
            {audience.map((row) => (
              <li key={row.id}>
                {reachable(row) ? <input type="checkbox" aria-label={row.customer} checked={chosen.includes(row.id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, row.id] : chosen.filter((id) => id !== row.id))} /> : null}
                <div className="grow">
                  <div className="row wrap">
                    <Link className="small break" href={`/p/${row.project.slug}/onprem?tab=upgrades`}>
                      <strong>{row.customer}</strong>
                    </Link>
                    <span className="mono xs muted">{row.version ?? t('onprem.tile.unknown')}</span>
                    <ChannelChip channel={row.channel} />
                    {row.covered ? null : <Chip tone="warn">{t('onprem.releases.notCovered')}</Chip>}
                  </div>
                  <p className="xs muted break">{row.recipients.length ? row.recipients.join(', ') : t('products.audience.noContact')}</p>
                </div>
                <span className="xs muted">{row.mailedAt ? t('products.audience.told', { time: since(row.mailedAt) }) : row.autoMail && live ? t('products.audience.auto') : ''}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">{t('products.audience.empty')}</p>
        )}
        {hidden ? <p className="xs muted">{t('products.fleet.hidden', { count: hidden })}</p> : null}
      </div>
      {telling ? (
        <TellDialog
          release={release}
          rows={rows}
          onClose={() => setTelling(false)}
          onDone={(outcome) => {
            setTelling(false);
            setChosen([]);
            setFailed(outcome.failed);
            if (outcome.sent.length) onFlash({ tone: 'ok', text: t('products.tell.sent', { count: outcome.sent.length, customers: outcome.sent.join(', ') }) });
          }}
        />
      ) : null}
    </Panel>
  );
}

function Contents({ release }: { release: ReleaseView }) {
  const t = useTranslator();
  const { content } = release;
  const env = Object.entries(content.env);
  return (
    <Panel title={t('products.contents.title')} icon="layers">
      <div className="stack-lg">
        <div className="stack">
          <h4>{t('products.contents.steps')}</h4>
          <ol className="op-plan-steps">
            {content.steps.map((step, index) => (
              <li key={index}>
                <span className="small break">{step.names?.[t.locale] ?? step.name}</span>
                <span className="row wrap">
                  {step.run ? <code className="xs">{step.run}</code> : <Chip>{t(`products.contents.do.${step.do ?? 'up'}`)}</Chip>}
                  {step.roles.map((role) => (
                    <Chip key={role} tone="info">
                      {role}
                    </Chip>
                  ))}
                  {step.once ? <Chip title={t('products.contents.onceHint')}>{t('products.contents.once')}</Chip> : null}
                  {step.run && step.changes === false ? <Chip title={t('products.contents.safeHint')}>{t('products.contents.safe')}</Chip> : null}
                </span>
              </li>
            ))}
          </ol>
        </div>
        {content.images.length ? (
          <div className="stack">
            <h4>{t('products.contents.images', { count: content.images.length })}</h4>
            <ul className="op-images">
              {content.images.map((image) => (
                <li key={`${image.ref}@${image.digest}`}>
                  <div className="row wrap">
                    <strong className="small">{image.name}</strong>
                    {image.tag ? <Chip>{image.tag}</Chip> : null}
                    {image.roles.map((role) => (
                      <Chip key={role} tone="info">
                        {role}
                      </Chip>
                    ))}
                  </div>
                  <code className="xs muted break">
                    {image.ref}@{image.digest}
                  </code>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {env.length ? (
          <div className="stack">
            <h4>{t('products.contents.env')}</h4>
            <pre className="code op-env">{env.map(([name, value]) => `${name}=${value}`).join('\n')}</pre>
          </div>
        ) : null}
        <Kv
          items={[
            [t('products.contents.health'), content.health.url ? <code key="health" className="break">{content.health.url}</code> : t('products.contents.healthContainers')],
            [t('products.contents.wait'), t('products.contents.seconds', { count: content.health.seconds })],
            ...(content.diskMb === null ? [] : ([[t('products.contents.disk'), `${content.diskMb} MB`]] as [string, string][])),
          ]}
        />
      </div>
    </Panel>
  );
}

function Identity({ release }: { release: ReleaseView }) {
  const t = useTranslator();
  const format = useFormat();
  const dated = (at: number | null, by: string | null = null) => (at === null ? null : by ? `${format.date(at)} · ${by}` : format.date(at));
  const rows: Fact[] = [
    [t('products.release.day'), format.day(release.releasedAt)],
    [t('onprem.support.title'), <SupportChip key="support" state={release.support} />],
    [t('products.release.minFrom'), release.minFrom ?? t('products.release.anyVersion')],
    [t('products.release.requiredStop'), t(release.requiredStop ? 'common.yes' : 'common.no')],
    [t('products.release.wayBack'), t(release.reversible ? 'products.release.wayBackYes' : 'products.release.wayBackNo')],
    [t('products.release.downtime'), release.downtimeMin === null ? t('products.release.notSaid') : t('products.release.minutes', { count: release.downtimeMin })],
    ...(release.deadline ? ([[t('products.release.deadline'), format.day(release.deadline)]] as Fact[]) : []),
    [t('products.release.signature'), release.signedBy ? <code key="key">{release.signedBy}</code> : t('products.release.unsigned')],
    ...(release.bundle ? ([[t('products.release.bundle'), <span key="bundle" className="row wrap">{format.bytes(release.bundle.size)}<CopyButton text={release.bundle.sha256} label="SHA-256" /></span>]] as Fact[]) : []),
    [t('products.release.source'), t(`products.release.source.${release.source}` as MessageKey)],
    [t('products.release.created'), dated(release.createdAt, release.createdBy)],
    ...(release.pilotAt ? ([[t('products.releaseState.pilot'), dated(release.pilotAt)]] as Fact[]) : []),
    ...(release.stableAt ? ([[t('products.releaseState.stable'), dated(release.stableAt)]] as Fact[]) : []),
    ...(release.withdrawnAt ? ([[t('products.releaseState.withdrawn'), dated(release.withdrawnAt)]] as Fact[]) : []),
  ];
  return (
    <Panel title={t('products.release.facts')} icon="info">
      <Kv items={rows} />
    </Panel>
  );
}

export function ReleaseScreen({ release, audience, hidden, mailReady }: { release: ReleaseView; audience: ReleaseAudience[]; hidden: number; mailReady: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const confirmed = useConfirmed();
  const [flash, setFlash] = useState<Flash>(null);
  const [open, setOpen] = useState<'edit' | 'withdraw' | null>(null);
  const notes = [
    { key: 'tr', name: 'Türkçe', text: release.notes.tr },
    { key: 'en', name: 'English', text: release.notes.en },
  ].filter((item) => item.text);
  const done = (next: Flash) => {
    setOpen(null);
    setFlash(next);
  };
  return (
    <div className="page">
      <PageHead
        eyebrow={
          <Trail
            steps={[
              { label: t('products.title'), href: '/products' },
              { label: release.product.name, href: `/products/${release.product.id}` },
            ]}
          />
        }
        title={
          <span className="row wrap">
            <span className="mono">{release.version}</span>
            <ReleaseChip state={release.state} />
            <KindChip kind={release.kind} />
          </span>
        }
        lede={t(`products.releaseState.${release.state}Hint`)}
        actions={
          allowed('products.releases') ? (
            <>
              <button type="button" className="btn" onClick={() => setOpen('edit')}>
                <Icon name="edit" size={15} />
                {t('common.edit')}
              </button>
              {release.state === 'draft' ? (
                <ConfirmButton
                  label={t('common.delete')}
                  title={t('products.release.deleteTitle', { version: release.version })}
                  body={t('products.release.deleteBody')}
                  confirmLabel={t('common.delete')}
                  icon="trash"
                  variant="danger"
                  onConfirm={async () => {
                    await confirmed(deleteReleaseAction(release.product.id, release.id));
                    router.push(`/products/${release.product.id}`);
                  }}
                />
              ) : null}
              <Rollout release={release} audience={audience} onWithdraw={() => setOpen('withdraw')} onFlash={setFlash} />
            </>
          ) : undefined
        }
      />
      <FlashNote flash={flash} onClose={() => setFlash(null)} />
      {release.state === 'withdrawn' && release.withdrawnFor ? <Notice tone="crit">{t('products.release.withdrawnFor', { reason: release.withdrawnFor })}</Notice> : null}
      {release.signed ? null : <Notice tone="warn">{t('products.release.unsignedHint')}</Notice>}
      {release.warnings.map((warning) => (
        <Notice key={warning} tone="warn">
          {t(`products.warning.${warning}`)}
        </Notice>
      ))}
      <div className="split">
        <div className="stack-lg">
          <Panel title={t('products.release.notes')} icon="file">
            {notes.length ? (
              <div className="stack-lg">
                {notes.map((item) => (
                  <div key={item.key} className="stack" lang={item.key}>
                    {notes.length > 1 ? <span className="eyebrow">{item.name}</span> : null}
                    <Notes text={item.text} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="small muted">{t('products.release.noNotes')}</p>
            )}
          </Panel>
          <Audience release={release} audience={audience} hidden={hidden} mailReady={mailReady && allowed('products.releases.tell')} onFlash={setFlash} />
          <Contents release={release} />
        </div>
        <Identity release={release} />
      </div>
      {open === 'edit' ? <ReleaseDialog productId={release.product.id} release={release} onClose={() => setOpen(null)} onDone={done} /> : null}
      {open === 'withdraw' ? <WithdrawDialog release={release} onClose={() => setOpen(null)} onDone={done} /> : null}
    </div>
  );
}
