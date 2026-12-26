'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import type { LoadTestRow } from '@/services/planning/loadtests';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { importLoadTestAction } from '../actions';
import { fromLocalInput } from './shared';

export function CapacityChip({ kind }: { kind: 'measured' | 'lower-bound' | null }) {
  const t = useTranslator();
  if (!kind) return <span className="faint xs">—</span>;
  return <Chip tone={kind === 'measured' ? 'ok' : 'info'}>{t(`loadtest.capacity.${kind}` as MessageKey)}</Chip>;
}

function ImportModal({ project, resources, open, onClose }: { project: { id: string; slug: string }; resources: { id: string; name: string; kind: string }[]; open: boolean; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [name, setName] = useState('');
  const [resourceId, setResourceId] = useState(resources[0]?.id ?? '');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [endedAt, setEndedAt] = useState('');
  const [startedAt, setStartedAt] = useState('');
  const [instances, setInstances] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('loadtest.import')}
      size="lg"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !text.trim() || !name.trim()}
            onClick={async () => {
              setPending(true);
              setError(null);
              const result = await importLoadTestAction(
                project.id,
                { name: name.trim(), resourceId: resourceId || null, startedAt: fromLocalInput(startedAt), endedAt: fromLocalInput(endedAt), instances: instances ? Number(instances) : null },
                text,
              );
              setPending(false);
              if ('error' in result) setError(result.error);
              else router.push(`/p/${project.slug}/tests/loadtests/${result.id}`);
            }}
          >
            {t('loadtest.importButton')}
          </button>
        </>
      }
    >
      <div className="stack">
        <label className="field">
          <span className="label">{t('loadtest.field.name')}</span>
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder={t('loadtest.field.namePlaceholder')} maxLength={120} />
        </label>
        <label className="field">
          <span className="label">{t('loadtest.field.resource')}</span>
          <SelectBox className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
            <option value="">{t('loadtest.field.noResource')}</option>
            {resources.map((resource) => (
              <option key={resource.id} value={resource.id}>
                {resource.name} · {t(`kind.${resource.kind}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('loadtest.field.resourceHint')}</span>
        </label>
        <label className="field">
          <span className="label">{t('loadtest.field.file')}</span>
          <input
            type="file"
            accept="application/json,.json"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (file.size > 2 * 1024 * 1024) {
                setError('loadtest.error.size');
                return;
              }
              setFileName(file.name);
              setText(await file.text());
              if (!name.trim()) setName(file.name.replace(/\.json$/i, ''));
            }}
          />
          <span className="hint">{fileName ? t('loadtest.field.fileLoaded', { name: fileName }) : t('loadtest.field.fileHint')}</span>
        </label>
        <label className="field">
          <span className="label">{t('loadtest.field.paste')}</span>
          <textarea className="input mono" rows={5} value={text} onChange={(event) => setText(event.target.value)} placeholder='{"metrics": { … }}' />
        </label>
        <div className="grid cols-3">
          <label className="field">
            <span className="label">{t('loadtest.field.startedAt')}</span>
            <input className="input" type="datetime-local" value={startedAt} onChange={(event) => setStartedAt(event.target.value)} />
          </label>
          <label className="field">
            <span className="label">{t('loadtest.field.endedAt')}</span>
            <input className="input" type="datetime-local" value={endedAt} onChange={(event) => setEndedAt(event.target.value)} />
          </label>
          <label className="field">
            <span className="label">{t('loadtest.field.instances')}</span>
            <input className="input" type="number" min={1} max={10000} value={instances} onChange={(event) => setInstances(event.target.value)} />
          </label>
        </div>
        <span className="hint">{t('loadtest.field.windowHint')}</span>
        {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
      </div>
    </Modal>
  );
}

export function LoadTestsView({
  project,
  rows,
  resources,
  endpoint,
}: {
  project: { id: string; slug: string };
  rows: LoadTestRow[];
  resources: { id: string; name: string; kind: string }[];
  endpoint: string | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [importing, setImporting] = useState(false);
  const url = endpoint ?? 'https://wizmoni.example.com/api/ingest/loadtests';
  const target = resources[0]?.name ?? 'edge-api';
  const curl = `k6 run --summary-export=summary.json load.js\ncurl -sS -X POST "${url}?resource=${encodeURIComponent(target)}&name=nightly-load" \\\n  -H "Authorization: Bearer $WIZMONI_INGEST_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  --data-binary @summary.json`;
  return (
    <div className="stack-lg">
      <Panel
        title={t('loadtest.title')}
        icon="gauge"
        actions={
          allowed('tests.loadTests.import') ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setImporting(true)}>
              <Icon name="upload" size={14} />
              {t('loadtest.import')}
            </button>
          ) : null
        }
      >
        {!rows.length ? (
          <Empty title={t('loadtest.empty')} body={t('loadtest.emptyBody')} />
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('loadtest.col.name')}</th>
                  <th>{t('loadtest.col.resource')}</th>
                  <th className="num">{t('loadtest.col.rate')}</th>
                  <th className="num">{t('loadtest.col.p95')}</th>
                  <th className="num">{t('loadtest.col.failed')}</th>
                  <th>{t('loadtest.col.thresholds')}</th>
                  <th className="num">{t('loadtest.col.perInstance')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const failed = row.summary.thresholds.filter((item) => !item.ok).length;
                  return (
                    <tr key={row.id}>
                      <td>
                        <Link href={`/p/${project.slug}/tests/loadtests/${row.id}`}>{row.name}</Link>
                        <div className="xs faint">
                          {format.dateTime(row.startedAt)} · {format.duration((row.endedAt - row.startedAt) / 1000)}
                        </div>
                      </td>
                      <td className="small">{row.resourceName ?? <span className="faint">{t('loadtest.field.noResource')}</span>}</td>
                      <td className="num">{format.rate(row.summary.requestRate ?? row.summary.iterationRate)}</td>
                      <td className="num">{row.summary.latencyMs?.p95 !== null && row.summary.latencyMs?.p95 !== undefined ? `${format.number(row.summary.latencyMs.p95, 0)} ms` : '—'}</td>
                      <td className="num">{row.summary.failedShare === null ? '—' : format.percent(row.summary.failedShare, 2)}</td>
                      <td>{!row.summary.thresholds.length ? <span className="faint xs">—</span> : failed ? <Chip tone="crit">{t('loadtest.thresholds.failed', { count: failed })}</Chip> : <Chip tone="ok">{t('loadtest.thresholds.passed', { count: row.summary.thresholds.length })}</Chip>}</td>
                      <td className="num">
                        {format.rate(row.analysis.perInstanceRate)}
                        <div>
                          <CapacityChip kind={row.analysis.capacityKind} />
                          {row.appliedAt ? <Chip tone="accent">{t('loadtest.applied')}</Chip> : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <div className="grid cols-2 align-start">
        <Panel title={t('loadtest.ci')} icon="code">
          <p className="small muted">{t('loadtest.ciBody')}</p>
          <CommandBlock command={curl} />
          <p className="xs faint" style={{ marginTop: 8 }}>
            {endpoint ? t('loadtest.ciToken') : t('loadtest.ciNoUrl')}
          </p>
        </Panel>
        <Panel title={t('loadtest.how')} icon="info">
          <ul className="plan-steps">
            <li>{t('loadtest.how.1')}</li>
            <li>{t('loadtest.how.2')}</li>
            <li>{t('loadtest.how.3')}</li>
            <li>{t('loadtest.how.4')}</li>
          </ul>
        </Panel>
      </div>
      {allowed('tests.loadTests.import') ? <ImportModal project={project} resources={resources} open={importing} onClose={() => setImporting(false)} /> : null}
    </div>
  );
}
