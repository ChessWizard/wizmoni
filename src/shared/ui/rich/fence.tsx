'use client';

import { useMemo } from 'react';
import { readChart } from '@/core/charts/spec';
import { parseTable, tableSeparator } from '@/core/files/model';
import type { NoteTone } from '@/core/markdown/parse';
import type { ReactNode } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { tableFile } from '@/shared/lib/figure-files';
import type { IconName } from '../icons';
import { Icon } from '../icons';
import { ChartBlock } from './chart-block';
import { CodeBlock } from './code-block';
import { DiagramBlock } from './diagram-block';
import { SvgBlock } from './svg-block';
import { CsvTable } from './table-block';
import { RichFigure } from './figure';

const DRAWN = ['mermaid', 'svg', 'chart', 'csv', 'tsv'];
const NOTE_ICON: Record<NoteTone, IconName> = { note: 'info', tip: 'check', important: 'bell', warning: 'alert', caution: 'alert' };

function ChartFence({ code }: { code: string }) {
  const t = useTranslator();
  const spec = useMemo(() => readChart(code), [code]);
  if (spec) return <ChartBlock spec={spec} source={code} />;
  return (
    <div className="stack-xs">
      <span className="xs muted">{t('rich.cannotChart')}</span>
      <CodeBlock code={code} lang="json" />
    </div>
  );
}

export function Fence({ lang, code, closed, streaming }: { lang: string; code: string; closed: boolean; streaming: boolean }) {
  const t = useTranslator();
  if (!closed && streaming && DRAWN.includes(lang))
    return (
      <div className="rich-wait" role="status">
        <Icon name="refresh" size={14} className="spin" />
        {t('rich.preparing')}
      </div>
    );
  if (closed && lang === 'mermaid') return <DiagramBlock source={code} />;
  if (closed && lang === 'chart') return <ChartFence code={code} />;
  if (closed && lang === 'svg' && /<svg[\s>]/i.test(code)) return <SvgBlock source={code} />;
  if (closed && (lang === 'csv' || lang === 'tsv') && code.trim())
    return (
      <RichFigure title={t('rich.table')} source={code} lang={lang} downloads={[tableFile(t('rich.table'), () => parseTable(code, tableSeparator(code, `table.${lang}`)), t)]}>
        <CsvTable text={code} name={`table.${lang}`} />
      </RichFigure>
    );
  return <CodeBlock code={code} lang={lang} />;
}

export function NoteBlock({ tone, children }: { tone: NoteTone; children: ReactNode }) {
  const t = useTranslator();
  return (
    <aside className={`md-note is-${tone}`}>
      <b>
        <Icon name={NOTE_ICON[tone]} size={14} />
        {t(`rich.note.${tone}`)}
      </b>
      {children}
    </aside>
  );
}
