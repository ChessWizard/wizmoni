'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type { CloudActionResult } from '@/features/security/cloud-actions';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import type { FetchError } from '@/shared/lib/fetcher';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { ButtonLink, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SkeletonLines } from '@/shared/ui/skeleton';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { AccountChoice, AccountView, RepairRow } from '@/services/cloudsec';
import { CloudIssues } from './cloud-issues';
import { CloudEvents, CloudGuards, CloudLog, readFailure } from './cloud-parts';
import type { CloudPlace } from './cloud-repairs';
import { CloudOutcome } from './cloud-repairs';
import { useDynamic } from './scan-bits';

type Part = 'issues' | 'guards' | 'events' | 'log';

function Tiles({ view }: { view: AccountView }) {
  const t = useTranslator();
  const format = useFormat();
  const count = (severity: string) => view.issues.filter((issue) => issue.severity === severity).length;
  const on = view.guards.filter((guard) => guard.on).length;
  const read = view.parts.filter((part) => part.state === 'read').length;
  const tile = (label: string, value: string, tone: string) => (
    <div key={label} className={`panel tile ${tone}`}>
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
    </div>
  );
  return (
    <div className="grid tiles-fit">
      {tile(t('severity.CRIT'), format.number(count('CRIT')), count('CRIT') ? 'crit' : 'ok')}
      {tile(t('severity.WARN'), format.number(count('WARN')), count('WARN') ? 'warn' : 'ok')}
      {tile(t('severity.INFO'), format.number(count('INFO')), '')}
      {view.guards.length ? tile(t('cloudsec.tile.guards'), t('cloudsec.tile.of', { count: on, total: view.guards.length }), '') : null}
      {tile(t('cloudsec.tile.parts'), t('cloudsec.tile.of', { count: read, total: view.parts.length }), read < view.parts.length ? 'warn' : 'ok')}
    </div>
  );
}

function Account({ projectId, account, log, ownAddress }: { projectId: string; account: AccountChoice; log: RepairRow[]; ownAddress: string | null }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const [part, setPart] = useState<Part>('issues');
  const [result, setResult] = useState<CloudActionResult | null>(null);
  const url = `/api/projects/${projectId}/security/cloud?account=${encodeURIComponent(account.key)}`;
  const { data, error, isValidating, mutate } = useSWR<AccountView, FetchError>(url, fetchJson, { revalidateOnFocus: false, revalidateOnReconnect: false });
  const failure = error ? readFailure(error) : null;
  const again = () => mutate(() => fetchJson<AccountView>(`${url}&fresh=1`), { revalidate: false }).catch(() => undefined);
  const at: CloudPlace = {
    projectId,
    account: account.key,
    ownAddress,
    onDone: (outcome) => {
      setResult(outcome);
      void mutate();
    },
  };
  const parts: { value: Part; label: string }[] = [
    { value: 'issues', label: data ? t('cloudsec.tab.issuesCount', { count: data.issues.length }) : t('cloudsec.tab.issues') },
    ...(data?.guards.length ? [{ value: 'guards' as const, label: t('cloudsec.tab.guards') }] : []),
    { value: 'events', label: t('cloudsec.tab.events') },
    { value: 'log', label: t('cloudsec.tab.log') },
  ];
  return (
    <>
      {data ? <Tiles view={data} /> : null}
      <Panel
        title={
          <span className="row" style={{ gap: 8 }}>
            <TechLogo tech={account.cloud} size={18} />
            {data?.account.title ?? account.label}
          </span>
        }
        actions={
          <>
            {data ? <span className="xs faint">{t('cloudsec.readAt', { ago: format.ago(data.at) })}</span> : null}
            <button type="button" className="btn btn-sm" disabled={isValidating} onClick={() => void again()}>
              <Icon name="refresh" size={14} className={isValidating ? 'spin' : undefined} />
              {t('cloudsec.again')}
            </button>
          </>
        }
        bodyClassName="stack"
      >
        <CloudOutcome result={result} />
        {failure ? <Notice tone="crit">{say(failure.error, failure.params, failure.error)}</Notice> : null}
        <Segmented value={part} options={parts} onChange={setPart} />
        {part === 'issues' ? data ? <CloudIssues view={data} at={at} /> : failure ? null : <Reading /> : null}
        {part === 'guards' && data ? <CloudGuards guards={data.guards} at={at} /> : null}
        {part === 'events' ? <CloudEvents projectId={projectId} account={account.key} /> : null}
        {part === 'log' ? <CloudLog rows={log} at={at} /> : null}
      </Panel>
    </>
  );
}

function Reading() {
  const t = useTranslator();
  return (
    <div className="stack">
      <span className="small muted">{t('cloudsec.reading')}</span>
      <SkeletonLines lines={8} />
    </div>
  );
}

/** The security settings of the project's Google Cloud, AWS and Azure accounts, and the repairs wizmoni can make there. */
export function CloudView({ projectId, slug, accounts, log, ownAddress }: { projectId: string; slug: string; accounts: AccountChoice[]; log: RepairRow[]; ownAddress: string | null }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const [key, setKey] = useState(accounts[0]?.key ?? '');
  const account = accounts.find((item) => item.key === key) ?? accounts[0];
  if (!account)
    return (
      <Panel>
        <Empty
          title={t('cloudsec.none')}
          body={t('cloudsec.noneBody')}
          action={
            allowed('settings.credentials') ? (
              <ButtonLink href={`/p/${slug}/settings?tab=providers`} variant="primary" icon="cloud">
                {t('cloudsec.connect')}
              </ButtonLink>
            ) : undefined
          }
        />
      </Panel>
    );
  return (
    <div className="stack-lg">
      <Panel title={t('cloudsec.title')} icon="cloud" bodyClassName="stack">
        <p className="small muted">{t('cloudsec.lede')}</p>
        {accounts.length > 1 ? (
          <div className="sec-choices" role="group" aria-label={t('cloudsec.account')}>
            {accounts.map((item) => (
              <button key={item.key} type="button" className={`sec-choice${item.key === account.key ? ' is-on' : ''}`} aria-pressed={item.key === account.key} onClick={() => setKey(item.key)}>
                <span className="row" style={{ gap: 8 }}>
                  <TechLogo tech={item.cloud} size={18} />
                  <span className="break">{item.label}</span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </Panel>
      <Account key={account.key} projectId={projectId} account={account} log={log} ownAddress={ownAddress} />
    </div>
  );
}
