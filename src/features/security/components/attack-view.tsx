'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import { inRanges, readRanges } from '@/core/net/cidr';
import { addressStanding } from '@/core/security/block-places';
import type { BlockingSettings } from '@/core/security/blocks';
import { BLOCK_ADDRESSES_MAX, isWanted } from '@/core/security/blocks';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { AttackDetail } from '@/services/security/attacks';
import type { PlaceRow } from '@/services/security/block-places';
import type { ScanActionResult } from '../scan-actions';
import { closeAttackAction } from '../scan-actions';
import { AttackList } from './attack-parts';
import { BlockDialog, BlockTable, Snippets, StandingChip, TroubledPlaces, hindering, standingIn } from './block-parts';
import { AttackAdviceDetail } from './problem-parts';
import { ReportMenu } from './report-parts';
import { ATTACK_STATUS_TONE, Outcome, OwaspTag, STAGE_TONE, useDynamic } from './scan-bits';

function DismissDialog({ projectId, attackId, onClose }: { projectId: string; attackId: string; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const id = useId();
  const [note, setNote] = useState('');
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('security.attack.dismissTitle')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || note.trim().length < 3}
            onClick={() =>
              start(async () => {
                const outcome = await closeAttackAction(projectId, attackId, note);
                setResult(outcome);
                if ('ok' in outcome) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {t('security.attack.dismiss')}
          </button>
        </>
      }
    >
      <p className="small muted">{t('security.attack.dismissBody')}</p>
      <div className="field">
        <label htmlFor={id}>{t('security.accept.note')}</label>
        <textarea id={id} className="input" rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {result && 'error' in result ? <Outcome result={result} /> : null}
    </Modal>
  );
}

export function AttackView({ projectId, slug, detail, blocking, places, extra }: { projectId: string; slug: string; detail: AttackDetail; blocking: BlockingSettings; places: PlaceRow[]; extra?: React.ReactNode }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const allowed = useAllowed();
  const { attack, blocks } = detail;
  const [chosen, setChosen] = useState<string[]>([]);
  const [blockingList, setBlockingList] = useState<string[] | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const wanted = blocks.filter((block) => isWanted(block.status));
  const blocked = new Set(wanted.map((block) => block.address));
  const standing = standingIn(places);
  const inPlace = new Set(wanted.filter((block) => standing(block) === 'ACTIVE').map((block) => block.address));
  const underway = wanted.some((block) => block.status === 'WAITING');
  const trusted = readRanges(detail.allow);
  const open = attack.sources.filter((source) => !blocked.has(source.address));
  const mayBlock = allowed('security.attacks.block');
  const answers = [
    { key: 'ok', value: attack.answers.ok, tone: 'crit' },
    { key: 'redirect', value: attack.answers.redirect, tone: 'info' },
    { key: 'refused', value: attack.answers.refused, tone: 'ok' },
    { key: 'failed', value: attack.answers.failed, tone: 'warn' },
  ] as const;
  const answered = answers.reduce((sum, item) => sum + item.value, 0);
  const facts = Object.entries(attack.detail).filter(([, value]) => value !== '' && value !== 0 && value !== false);
  const block =
    mayBlock && open.length ? (
      <button type="button" className="btn btn-danger btn-sm" onClick={() => setBlockingList(chosen.length ? chosen : open.slice(0, BLOCK_ADDRESSES_MAX).map((source) => source.address))}>
        <Icon name="shield" size={14} />
        {chosen.length ? t('security.block.submit', { count: chosen.length }) : t('security.block.all', { count: Math.min(BLOCK_ADDRESSES_MAX, open.length) })}
      </button>
    ) : null;
  const pick = (address: string) => setChosen(chosen.includes(address) ? chosen.filter((item) => item !== address) : [...chosen, address]);
  return (
    <div className="stack-lg">
      <AutoRefresh when={attack.status === 'ACTIVE' || underway} everyMs={underway ? 10_000 : 30_000} />
      <Notice tone={attack.stage === 'breach' ? 'crit' : attack.stage === 'answered' ? 'warn' : 'info'}>
        <div className="stack" style={{ gap: 8 }}>
        <div className="row wrap" style={{ gap: 6 }}>
          <SeverityChip severity={attack.severity} />
          <Chip tone={STAGE_TONE[attack.stage]}>{t(`attack.stage.${attack.stage}`)}</Chip>
          <Chip tone={ATTACK_STATUS_TONE[attack.status]}>{t(`attack.status.${attack.status}`)}</Chip>
          <OwaspTag risk={attack.owasp} />
        </div>
        <p className="small">
          {t(`attack.typeHint.${attack.type}`)} {t(`attack.stageHint.${attack.stage}`)}
        </p>
        {attack.partial ? <p className="xs muted">{t('attack.partial')}</p> : null}
        </div>
      </Notice>

      <div className="row wrap" style={{ gap: 8 }}>
        {block}
        {extra}
        <ReportMenu projectId={projectId} of="attack" id={attack.id} />
        {detail.logs ? (
          <ButtonLink small icon="logs" href={detail.logs}>
            {t('attack.openLogs')}
          </ButtonLink>
        ) : null}
        {detail.finding ? (
          <ButtonLink small icon="insights" href={`/p/${slug}/insights?f=${detail.finding}`}>
            {t('security.plan.finding')}
          </ButtonLink>
        ) : null}
        {attack.status !== 'DISMISSED' && allowed('security.attacks.act') ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDismissing(true)}>
            <Icon name="x" size={14} />
            {t('security.attack.dismiss')}
          </button>
        ) : null}
      </div>

      <div className="grid cols-4 sec-pair">
        <div className="panel tile">
          <span className="tile-label">{t('attack.tile.requests')}</span>
          <span className="tile-value">{format.compact(attack.requests)}</span>
          <span className="tile-sub">{t('attack.tile.peak', { count: format.number(attack.peakPerMinute) })}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('attack.tile.addresses')}</span>
          <span className="tile-value">{format.number(attack.addresses)}</span>
          <span className="tile-sub">{inPlace.size ? t('attack.blockedCount', { count: inPlace.size }) : t('attack.tile.noneBlocked')}</span>
        </div>
        <div className={`panel tile ${answers[0].value && attack.stage !== 'attempt' ? 'crit' : ''}`}>
          <span className="tile-label">{t('attack.tile.answered')}</span>
          <span className="tile-value">{answered ? format.number(answers[0].value) : '—'}</span>
          <span className="tile-sub">{t('attack.tile.answeredSub')}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('attack.tile.lasted')}</span>
          <span className="tile-value small">{format.duration(Math.max(1, Math.round((attack.lastSeenAt - attack.startedAt) / 1000)))}</span>
          <span className="tile-sub">{t('attack.tile.last', { ago: format.ago(attack.lastSeenAt) })}</span>
        </div>
      </div>

      <TroubledPlaces projectId={projectId} slug={slug} places={hindering(blocks, places)} />

      <div className="split">
        <div className="stack-lg">
          <Panel title={t('attack.todo')} icon="list">
            <AttackAdviceDetail attack={attack} fixes={detail.fixes} action={block} />
          </Panel>
          <Panel title={t('attack.sources')} icon="globe" bodyClassName="stack">
            {attack.sources.length ? (
              <div className="table-wrap">
                <table className="table compact">
                  <thead>
                    <tr>
                      {mayBlock ? <th aria-label={t('attack.choose')} /> : null}
                      <th>{t('attack.col.address')}</th>
                      <th className="num">{t('attack.col.requests')}</th>
                      <th className="hide-md">{t('attack.col.agent')}</th>
                      <th className="hide-sm">{t('attack.col.seen')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attack.sources.map((source) => (
                      <tr key={source.address}>
                        {mayBlock ? (
                          <td>
                            <input type="checkbox" aria-label={t('attack.chooseOne', { address: source.address })} disabled={blocked.has(source.address)} checked={chosen.includes(source.address)} onChange={() => pick(source.address)} />
                          </td>
                        ) : null}
                        <td>
                          <span className="mono small break">{source.address || '—'}</span>
                          <span className="row wrap" style={{ gap: 4 }}>
                            {blocked.has(source.address) ? <StandingChip standing={addressStanding(wanted.filter((row) => row.address === source.address).map(standing))} /> : null}
                            {inRanges(source.address, trusted) ? <Chip tone="info">{t('attack.trusted')}</Chip> : null}
                          </span>
                        </td>
                        <td className="num small">{format.number(source.requests)}</td>
                        <td className="xs muted hide-md">
                          <span className="sec-agent">{source.agent || '—'}</span>
                        </td>
                        <td className="xs muted hide-sm">{format.dateTime(source.lastAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="small muted">{t('attack.noSources')}</p>
            )}
            {attack.addresses > attack.sources.length ? <p className="xs faint">{t('attack.moreSources', { shown: attack.sources.length, total: attack.addresses })}</p> : null}
          </Panel>
          {attack.routes.length ? (
            <Panel title={t('attack.routes')} icon="link">
              <div className="table-wrap">
                <table className="table compact">
                  <thead>
                    <tr>
                      <th>{t('attack.col.route')}</th>
                      <th className="num">{t('attack.col.requests')}</th>
                      <th className="num">{t('attack.col.answered')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attack.routes.map((route) => (
                      <tr key={`${route.method} ${route.path}`}>
                        <td className="mono small break">
                          <span className="faint">{route.method}</span> {route.path}
                        </td>
                        <td className="num small">{format.number(route.requests)}</td>
                        <td className={`num small ${route.answered ? 'warn-text' : ''}`}>{format.number(route.answered)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
        </div>
        <div className="stack-lg">
          <Panel title={t('attack.facts')} icon="info" bodyClassName="stack">
            <Kv
              items={[
                [
                  t('attack.col.resource'),
                  <span key="resource" className="row" style={{ gap: 6 }}>
                    <ResourceMark kind={attack.resourceKind} memberKind={attack.memberKind} size={14} />
                    <Link href={`/p/${slug}/resources/${attack.resourceId}/security`}>{attack.resourceName}</Link>
                  </span>,
                ],
                [t('attack.started'), format.dateTime(attack.startedAt)],
                [t('attack.lastSeen'), format.dateTime(attack.lastSeenAt)],
                ...facts.map(([key, value]): [React.ReactNode, React.ReactNode] => [say(`attack.detail.${key}`, undefined, key), typeof value === 'number' ? format.number(value) : typeof value === 'boolean' ? t('common.yes') : value]),
                ...(attack.closedBy ? ([[t('attack.closedBy'), `${attack.closedBy}${attack.closedAt ? ` · ${format.dateTime(attack.closedAt)}` : ''}`]] as [React.ReactNode, React.ReactNode][]) : []),
                ...(attack.note ? ([[t('security.accept.note'), attack.note]] as [React.ReactNode, React.ReactNode][]) : []),
              ]}
            />
            {answered ? (
              <div className="stack" style={{ gap: 6 }}>
                <span className="label">{t('attack.answers')}</span>
                <span className="sec-bar sec-answers">
                  {answers.map((item) => (item.value ? <span key={item.key} className={`sec-bar-fill ${item.tone}`} style={{ width: `${(item.value / answered) * 100}%` }} title={`${t(`attack.answer.${item.key}`)}: ${format.number(item.value)}`} /> : null))}
                </span>
                <ul className="sec-legend">
                  {answers.map((item) => (
                    <li key={item.key} data-tone={item.tone}>
                      {t(`attack.answer.${item.key}`)} <b>{format.number(item.value)}</b>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Panel>
          {detail.related.length ? (
            <Panel title={t('attack.related')} icon="trace" bodyClassName="stack">
              <p className="xs muted">{t('attack.relatedHint')}</p>
              <AttackList slug={slug} rows={detail.related} />
            </Panel>
          ) : null}
          {open.length && !places.length ? (
            <Panel title={t('security.snippet.title')} icon="code" bodyClassName="stack">
              <p className="small muted">{t('attack.snippetLede')}</p>
              <Snippets addresses={open.slice(0, BLOCK_ADDRESSES_MAX).map((source) => source.address)} />
            </Panel>
          ) : null}
        </div>
      </div>
      {blocks.length ? (
        <Panel title={t('attack.blocks')} icon="shield" bodyClassName="stack">
          <BlockTable projectId={projectId} slug={slug} rows={blocks} places={places} usual={blocking.hours} attackId={attack.id} />
        </Panel>
      ) : null}
      {blockingList ? <BlockDialog projectId={projectId} slug={slug} addresses={blockingList} attackId={attack.id} blocking={blocking} places={places} onClose={() => { setBlockingList(null); setChosen([]); }} /> : null}
      {dismissing ? <DismissDialog projectId={projectId} attackId={attack.id} onClose={() => setDismissing(false)} /> : null}
    </div>
  );
}
