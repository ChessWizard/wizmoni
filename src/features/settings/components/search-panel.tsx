'use client';

import { useEffect, useState, useTransition } from 'react';
import type { EmbeddingProvider } from '@/core/knowledge/embeddings';
import type { SearchView } from '@/services/knowledge/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import { PasswordInput } from '@/shared/ui/password-input';
import { Chip, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '../actions';
import { downloadModelAction, reindexAction, removeModelAction, saveSearchAction, searchViewAction, testSearchAction } from '../search-actions';
import { FormResultLine } from './form-result';

function megabytes(bytes: number): string {
  return (bytes / 1_048_576).toFixed(bytes > 10_485_760 ? 0 : 1);
}

export function SearchPanel({ initial }: { initial: SearchView }) {
  const t = useTranslator();
  const format = useFormat();
  const [view, setView] = useState(initial);
  const [provider, setProvider] = useState<EmbeddingProvider>(initial.provider);
  const [model, setModel] = useState<string | null>(initial.model);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [weight, setWeight] = useState(initial.semanticWeight);
  const [result, setResult] = useState<FormResult>(undefined);
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [similarity, setSimilarity] = useState<number | null>(null);
  const [testResult, setTestResult] = useState<FormResult>(undefined);
  const [pending, start] = useTransition();
  const downloading = view.local.status === 'downloading';

  useEffect(() => {
    if (!downloading && view.embedded >= view.chunks) return;
    const timer = window.setInterval(() => {
      void searchViewAction().then(setView);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [downloading, view.embedded, view.chunks]);

  const models = view.models.filter((item) => item.provider === provider);
  const remote = provider === 'voyage' || provider === 'openai';
  const run = (work: () => Promise<FormResult>) =>
    start(async () => {
      setResult(await work());
      setView(await searchViewAction());
    });

  const localChip =
    view.local.status === 'ready' ? (
      <Chip tone="ok">{t('search.local.ready')}</Chip>
    ) : downloading ? (
      <Chip tone="info">{t('search.local.downloading', { done: megabytes(view.local.bytes), total: view.local.total ? megabytes(view.local.total) : '…' })}</Chip>
    ) : view.local.status === 'failed' ? (
      <Chip tone="crit" title={view.local.error ?? undefined}>
        {t('search.local.failed')}
      </Chip>
    ) : (
      <Chip tone="warn">{t('search.local.missing')}</Chip>
    );

  return (
    <Panel
      title={t('search.title')}
      icon="search"
      actions={
        <div className="row wrap">
          <Chip tone={view.pgvector ? 'ok' : 'muted'} title={view.pgvector ? t('search.pgvector.onHint') : t('search.pgvector.offHint')}>
            {view.pgvector ? t('search.pgvector.on') : t('search.pgvector.off')}
          </Chip>
          {view.activeModel ? <Chip tone="muted">{t('search.coverage', { embedded: format.number(view.embedded), chunks: format.number(view.chunks) })}</Chip> : null}
        </div>
      }
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            const saved = await saveSearchAction({ provider, model, apiKey: apiKey.trim() || null, clearKey, semanticWeight: weight });
            setApiKey('');
            setClearKey(false);
            return saved;
          });
        }}
      >
        <p className="small muted">{t('search.lede')}</p>
        <div className="field">
          <span className="label">{t('search.provider')}</span>
          <Segmented<EmbeddingProvider>
            value={provider}
            onChange={(value) => {
              setProvider(value);
              setModel(view.models.find((item) => item.provider === value)?.id ?? null);
            }}
            options={[
              { value: 'local', label: t('search.provider.local') },
              { value: 'voyage', label: 'Voyage AI' },
              { value: 'openai', label: 'OpenAI' },
              { value: 'off', label: t('search.provider.off') },
            ]}
          />
          <span className="hint">{t(`search.provider.${provider}Hint`)}</span>
        </div>
        {provider !== 'off' ? (
          <div className="form-grid">
            <div className="field">
              <span className="label">{t('search.model')}</span>
              <SelectBox className="select" value={model ?? ''} onChange={(event) => setModel(event.target.value || null)}>
                {models.map((item) => (
                  <option key={item.id} value={item.id}>
                    {`${item.id} · ${item.dimensions}d`}
                  </option>
                ))}
              </SelectBox>
            </div>
            {remote ? (
              <div className="field">
                <label htmlFor="search-key">{t('search.key')}</label>
                <PasswordInput id="search-key" className="input mono" value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" disabled={clearKey} placeholder={view.keyHint && view.provider === provider ? `${t('channel.keepSecret')} (${view.keyHint})` : ''} />
                {view.keyHint ? (
                  <label className="check small">
                    <input type="checkbox" checked={clearKey} onChange={(event) => setClearKey(event.target.checked)} />
                    {t('search.clearKey')}
                  </label>
                ) : null}
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="search-weight">{t('search.weight', { value: weight.toFixed(1) })}</label>
              <input id="search-weight" type="range" min={0} max={3} step={0.1} value={weight} onChange={(event) => setWeight(Number(event.target.value))} />
              <span className="hint">{t('search.weightHint')}</span>
            </div>
          </div>
        ) : null}
        {provider === 'local' ? (
          <div className="search-local">
            <div className="row wrap">
              {localChip}
              <span className="small muted mono break">{view.local.dir}</span>
            </div>
            <p className="small muted">{t('search.local.hint')}</p>
            <div className="row wrap">
              <button type="button" className="btn" disabled={pending || downloading || view.local.status === 'ready'} onClick={() => run(downloadModelAction)}>
                <Icon name="download" size={14} />
                {t('search.local.download')}
              </button>
              {view.local.status === 'ready' ? (
                <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => run(removeModelAction)}>
                  <Icon name="trash" size={14} />
                  {t('search.local.remove')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="row wrap">
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
            {t('common.save')}
          </button>
          <button type="button" className="btn" disabled={pending || !view.chunks} onClick={() => run(reindexAction)} title={t('search.reindex.hint')}>
            <Icon name="refresh" size={14} />
            {t('search.reindex')}
          </button>
        </div>
        <FormResultLine result={result} />
      </form>
      <div className="search-test">
        <h3 className="small-title">{t('search.test.title')}</h3>
        <p className="small muted">{t('search.test.lede')}</p>
        <div className="form-grid">
          <input className="input" value={left} onChange={(event) => setLeft(event.target.value)} placeholder={t('search.test.question')} maxLength={500} />
          <input className="input" value={right} onChange={(event) => setRight(event.target.value)} placeholder={t('search.test.passage')} maxLength={500} />
        </div>
        <div className="row wrap">
          <button
            type="button"
            className="btn"
            disabled={pending || !left.trim() || !right.trim()}
            onClick={() =>
              start(async () => {
                const tested = await testSearchAction(left, right);
                setTestResult(tested.result);
                setSimilarity(tested.similarity);
              })
            }
          >
            <Icon name="zap" size={14} />
            {t('search.test.run')}
          </button>
          {similarity !== null ? <Chip tone={similarity >= 0.8 ? 'ok' : similarity >= 0.7 ? 'warn' : 'muted'}>{t('search.test.similarity', { value: format.number(similarity, 3) })}</Chip> : null}
        </div>
        <FormResultLine result={testResult} />
      </div>
    </Panel>
  );
}
