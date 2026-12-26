'use client';

import { useMemo } from 'react';
import { highlight } from '@/core/markdown/highlight';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { CopyButton } from '../interactive';

export function CodeText({ code, lang }: { code: string; lang: string }) {
  const tokens = useMemo(() => highlight(code, lang), [code, lang]);
  return (
    <code>
      {tokens.map((token, index) =>
        token.kind === 'plain' ? (
          token.text
        ) : (
          <span key={index} className={`tok-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </code>
  );
}

export function CodeBlock({ code, lang = '', tall = false }: { code: string; lang?: string; tall?: boolean }) {
  const t = useTranslator();
  return (
    <div className={cn('rich-code', tall && 'is-tall')}>
      <div className="rich-bar">
        <span className="rich-bar-name mono">{lang || t('rich.text')}</span>
        <CopyButton text={code} />
      </div>
      <pre tabIndex={0}>
        <CodeText code={code} lang={lang} />
      </pre>
    </div>
  );
}
