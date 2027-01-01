'use client';

import { useMemo, useState } from 'react';
import type { CloudArea, Fact, PartReading } from '@/core/cloudsec/model';
import { CLOUD_AREAS, areaOfCloudRule } from '@/core/cloudsec/model';
import type { Severity } from '@/core/rules/types';
import { SEVERITIES } from '@/core/rules/types';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { LongText } from '@/shared/ui/long-text';
import { Chip, Empty, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { AcceptedIssue, AccountView, IssueView } from '@/services/cloudsec';
import { reopenCloudAction } from '../cloud-actions';
import type { CloudPlace } from './cloud-repairs';
import { AcceptIssue, RepairButtons, RepairCommands } from './cloud-repairs';
import { SEVERITY_TONE } from './scan-bits';

const SHOWN = 40;

export function useIssueText() {
  const t = useTranslator();
  return ({ rule, params }: Pick<IssueView, 'rule' | 'params'>, what: 'title' | 'message' | 'why' | 'fix') => t(`cloudsec.rule.${rule}.${what}` as MessageKey, params);
}

function FactValue({ fact }: { fact: Fact }) {
  const format = useFormat();
  const { value, time, label } = fact;
  if (time) return <>{format.dateTime(Number(value))}</>;
  if (typeof value === 'number') return <>{format.number(value)}</>;
  return label === 'description' ? <LongText text={value} className="sec-prose" /> : <>{value}</>;
}

function IssueBody({ issue, at, account }: { issue: IssueView; at: CloudPlace; account: AccountView['account'] }) {
  const t = useTranslator();
  const text = useIssueText();
  const allowed = useAllowed();
  const [accepting, setAccepting] = useState(false);
  return (
    <div className="sec-step-body">
      <div className="sec-problem">
        <p className="sec-text small">{text(issue, 'message')}</p>
        {issue.facts.length ? (
          <dl className="sec-evidence">
            {issue.facts.map((fact) => (
              <div key={fact.label}>
                <dt>{t(`cloudsec.fact.${fact.label}`)}</dt>
                <dd>
                  <FactValue fact={fact} />
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <section className="sec-part">
          <h5>{t('cloudsec.why')}</h5>
          <p className="sec-text small muted">{text(issue, 'why')}</p>
        </section>
        <section className="sec-part">
          <h5>{t('cloudsec.whatToDo')}</h5>
          <p className="sec-text small">{text(issue, 'fix')}</p>
          <div className="row wrap" style={{ gap: 6 }}>
            <RepairButtons at={at} issue={issue.key} offers={issue.repairs} name={issue.name} />
            {issue.url ? (
              <a className="btn btn-sm" href={issue.url} target="_blank" rel="noreferrer noopener">
                <Icon name="external" size={14} />
                {t(`cloudsec.console.${account.cloud}`)}
              </a>
            ) : null}
            {allowed('security.findings') ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAccepting(true)}>
                <Icon name="check" size={14} />
                {t('security.accept.open')}
              </button>
            ) : null}
          </div>
          <RepairCommands offers={issue.repairs} />
        </section>
      </div>
      {accepting ? <AcceptIssue at={at} issue={issue.key} name={issue.name} onClose={() => setAccepting(false)} /> : null}
    </div>
  );
}

function IssueRow({ issue, at, account }: { issue: IssueView; at: CloudPlace; account: AccountView['account'] }) {
  const t = useTranslator();
  const text = useIssueText();
  const [open, setOpen] = useState(false);
  return (
    <li className="sec-step">
      <button type="button" className="sec-step-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Chip tone={SEVERITY_TONE[issue.severity]}>{t(`severity.${issue.severity}`)}</Chip>
        <span className="sec-step-title">
          <span>{text(issue, 'title')}</span>
          <span className="xs muted">{[issue.name, issue.place].filter(Boolean).join(' · ')}</span>
        </span>
        {issue.repairedAt ? <Chip tone="info">{t('cloudsec.settling')}</Chip> : null}
        <Icon name="chevron" size={14} className={open ? 'sec-turn' : undefined} />
      </button>
      {open ? <IssueBody issue={issue} at={at} account={account} /> : null}
    </li>
  );
}

function AcceptedRow({ issue, at }: { issue: AcceptedIssue; at: CloudPlace }) {
  const t = useTranslator();
  const text = useIssueText();
  const format = useFormat();
  const allowed = useAllowed();
  const { by, at: when, until, note, id } = issue.accepted;
  return (
    <li className="sec-spot">
      <div className="stack-xs grow">
        <span className="small">
          <b>{text(issue, 'title')}</b> · {issue.name}
        </span>
        <span className="xs muted">
          {t('security.acceptedBy', { by, date: format.date(when), until: until === null ? t('security.accept.never') : format.date(until) })}
          {note ? ` — “${note}”` : ''}
        </span>
      </div>
      {allowed('security.findings') ? (
        <ActionButton small variant="ghost" icon="refresh" action={async () => at.onDone(await reopenCloudAction(at.projectId, id))}>
          {t('security.reopen')}
        </ActionButton>
      ) : null}
    </li>
  );
}

/** What could not be read, with the right that is missing: silence here would look like safety. */
export function UnreadParts({ parts }: { parts: readonly PartReading[] }) {
  const t = useTranslator();
  const unread = parts.filter((part) => part.state === 'denied' || part.state === 'failed');
  const cut = parts.filter((part) => part.more);
  const off = parts.filter((part) => part.state === 'off');
  if (!unread.length && !cut.length && !off.length) return null;
  const line = (part: PartReading) => (
    <li key={`${part.part}/${part.source ?? ''}`} className="stack-xs">
      <span className="small">
        <b>{[t(`cloudsec.part.${part.part}`), part.source].filter(Boolean).join(' · ')}</b> — {part.more ? t('cloudsec.state.more', { count: part.count ?? 0 }) : t(`cloudsec.state.${part.state}`)}
      </span>
      {part.state === 'denied' ? <span className="xs muted break">{t('cloudsec.fix.needs', { needs: part.needs })}</span> : null}
      {part.state === 'failed' && part.message ? <span className="xs muted break">{part.message}</span> : null}
    </li>
  );
  return (
    <Notice tone={unread.length || cut.length ? 'warn' : 'info'}>
      <div className="stack-xs">
        <span className="small">{unread.length ? t('cloudsec.unread', { count: unread.length }) : cut.length ? t('cloudsec.cut', { count: cut.length }) : t('cloudsec.off', { count: off.length })}</span>
        <details className="sec-details" open={unread.length > 0 && unread.length <= 3}>
          <summary>{t('cloudsec.unreadShow')}</summary>
          <ul className="sec-pick">{[...unread, ...cut, ...off].map(line)}</ul>
        </details>
      </div>
    </Notice>
  );
}

export function CloudIssues({ view, at }: { view: AccountView; at: CloudPlace }) {
  const t = useTranslator();
  const text = useIssueText();
  const [area, setArea] = useState<CloudArea | ''>('');
  const [severity, setSeverity] = useState<Severity | ''>('');
  const [search, setSearch] = useState('');
  const [most, setMost] = useState(SHOWN);
  const { issues, accepted, parts, account } = view;
  const counts = useMemo(() => new Map(CLOUD_AREAS.map((item) => [item, issues.filter((issue) => areaOfCloudRule(issue.rule) === item).length])), [issues]);
  const wanted = search.trim().toLowerCase();
  const shown = issues.filter((issue) => (!area || areaOfCloudRule(issue.rule) === area) && (!severity || issue.severity === severity) && (!wanted || [text(issue, 'title'), issue.name, issue.place, ...issue.facts.map((fact) => String(fact.value))].join(' ').toLowerCase().includes(wanted)));
  return (
    <div className="stack">
      <UnreadParts parts={parts} />
      {issues.length ? (
        <>
          <div className="row wrap sec-coverage-states">
            {CLOUD_AREAS.map((item) => (
              <button key={item} type="button" className="sec-coverage-state" data-state={counts.get(item) ? 'failed' : 'passed'} aria-pressed={area === item} disabled={!counts.get(item)} onClick={() => setArea(area === item ? '' : item)}>
                {t(`cloudsec.area.${item}`)} <b>{counts.get(item)}</b>
              </button>
            ))}
          </div>
          <div className="sec-filters">
            <input className="input sec-filter" type="search" value={search} placeholder={t('cloudsec.search')} aria-label={t('cloudsec.search')} onChange={(event) => setSearch(event.target.value)} />
            <SelectBox className="select" aria-label={t('cloudsec.severity')} value={severity} onChange={(event) => setSeverity(event.target.value as Severity | '')}>
              <option value="">{t('cloudsec.everySeverity')}</option>
              {[...SEVERITIES].reverse().map((item) => (
                <option key={item} value={item}>
                  {t(`severity.${item}`)}
                </option>
              ))}
            </SelectBox>
          </div>
        </>
      ) : null}
      {shown.length ? (
        <ul className="sec-steps">
          {shown.slice(0, most).map((issue) => (
            <IssueRow key={issue.key} issue={issue} at={at} account={account} />
          ))}
        </ul>
      ) : (
        <Empty title={issues.length ? t('cloudsec.noMatch') : t('cloudsec.clean')} body={issues.length ? undefined : t('cloudsec.cleanBody')} />
      )}
      {shown.length > most ? (
        <button type="button" className="btn btn-sm sec-add" onClick={() => setMost(most + SHOWN)}>
          <Icon name="down" size={14} />
          {t('cloudsec.more', { count: shown.length - most })}
        </button>
      ) : null}
      {accepted.length ? (
        <details className="sec-details">
          <summary>{t('cloudsec.accepted', { count: accepted.length })}</summary>
          <ul className="sec-spots">
            {accepted.map((issue) => (
              <AcceptedRow key={issue.key} issue={issue} at={at} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
