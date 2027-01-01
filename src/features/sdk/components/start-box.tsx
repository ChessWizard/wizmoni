'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { describeError } from '@/core/format/errors';
import type { StudioPlace } from '@/core/sdk/links';
import { studioHref } from '@/core/sdk/links';
import type { SdkProduct } from '@/core/sdk/manifest';
import { said } from '@/core/sdk/manifest';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { ClaudeTextCount, ClaudeTextarea, overLimit } from '@/shared/ui/claude-text';
import { Icon } from '@/shared/ui/icons';
import { Notice, Panel } from '@/shared/ui/primitives';
import { planStartAction } from '../actions';
import { handOn } from '../lib/handed-on';

const EXAMPLES = 4;

export function StartBox({ products, place }: { products: readonly SdkProduct[]; place: StudioPlace }) {
  const t = useTranslator();
  const locale = useLocale();
  const router = useRouter();
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const examples = products.flatMap((product) => product.asks).slice(0, EXAMPLES);
  const send = () => {
    if (!prompt.trim() || pending) return;
    start(async () => {
      setError(null);
      try {
        const parts = products.flatMap((product) => product.parts.map((part) => ({ id: `${product.id}/${part.id}`, kind: part.kind, name: part.name.en, about: part.about.en })));
        const answer = await planStartAction({ prompt: prompt.trim(), parts });
        if ('error' in answer) return setError(answer.error);
        const { part, technology, bot } = answer.plan;
        const [productId, partId] = part.split('/');
        handOn(part, prompt.trim());
        router.push(studioHref(productId, partId, { ...place, ...(bot ? { subject: { kind: 'bot', id: bot } } : {}), technology }));
      } catch (failed) {
        setError(describeError(failed));
      }
    });
  };
  return (
    <Panel title={t('sdk.home.describe')} icon="assistant" bodyClassName="stack">
      <p className="small muted">{t('sdk.home.describeHint')}</p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <ClaudeTextarea
          className="input"
          rows={3}
          value={prompt}
          disabled={pending}
          lang={locale}
          placeholder={t('sdk.home.placeholder')}
          aria-label={t('sdk.home.describe')}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              send();
            }
          }}
        />
        <ClaudeTextCount value={prompt} />
        <div className="row wrap spread">
          <span className="sdk-examples is-row">
            {examples.map((example) => (
              <button key={example.en} type="button" className="sdk-example" disabled={pending} onClick={() => setPrompt(said(example, locale))}>
                {said(example, locale)}
              </button>
            ))}
          </span>
          <button type="submit" className="btn btn-primary" disabled={pending || !prompt.trim() || overLimit(prompt)}>
            <Icon name={pending ? 'refresh' : 'assistant'} size={15} className={pending ? 'spin' : undefined} />
            {t(pending ? 'sdk.home.starting' : 'sdk.home.start')}
          </button>
        </div>
      </form>
      {error ? <Notice tone="crit">{saidText(t, error)}</Notice> : null}
    </Panel>
  );
}
