'use client';

import type { ReactNode } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { useAllowed } from '@/features/access/components/access-provider';
import { DropArea } from '@/features/claude-files/components/attach';
import { ReferenceField } from '@/features/bots/components/reference-field';
import { ClaudeTextCount, ClaudeTextarea, overLimit } from '@/shared/ui/claude-text';
import type { DownloadChoice } from '@/shared/ui/download-menu';
import { DownloadMenu } from '@/shared/ui/download-menu';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { Chip, Notice } from '@/shared/ui/primitives';
import type { Claude, Plan, Turn } from '../lib/use-claude';

const MOST_CHANGES = 14;

/** Building by describing: what is wanted is written, the answer is on the page beside it. */
export function ClaudePanel<P extends Plan>({ claude, hint, placeholder, examples, undo, downloads, children }: { claude: Claude<P>; hint: string; placeholder: string; examples: readonly string[]; undo: (() => void) | null; downloads: (turn: Turn<P>) => DownloadChoice[]; children?: (turn: Turn<P>) => ReactNode }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const { turns, prompt, setPrompt, isBusy, error, canSend, send, attachments } = claude;
  if (!allowed('sdk.claude')) return <Notice>{t('sdk.claude.askAccess')}</Notice>;
  return (
    <DropArea attachments={attachments} className="sdk-claude">
      <p className="small muted">{hint}</p>
      {turns.length ? (
        <ol className="sdk-turns">
          {turns.map((turn, index) => {
            const isLast = index === turns.length - 1;
            return (
              <li key={turn.id}>
                {turn.prompt ? <p className="sdk-turn-asked">{turn.prompt}</p> : null}
                <div className="sdk-turn">
                  <p>
                    <InlineMarkdown text={turn.plan.summary} />
                  </p>
                  {turn.changes.length ? (
                    <span className="row wrap sdk-turn-changes">
                      {turn.changes.slice(0, MOST_CHANGES).map((change) => (
                        <Chip key={change} tone="accent">
                          {change}
                        </Chip>
                      ))}
                      {turn.changes.length > MOST_CHANGES ? <Chip>{t('sdk.claude.moreChanges', { count: turn.changes.length - MOST_CHANGES })}</Chip> : null}
                    </span>
                  ) : null}
                  {turn.unknown.length ? <span className="xs muted">{t('sdk.claude.unknown', { names: turn.unknown.join(', ') })}</span> : null}
                  {children?.(turn)}
                  {turn.plan.questions.length ? (
                    <div className="stack-xs">
                      <span className="xs muted">{t('sdk.claude.questions')}</span>
                      {turn.plan.questions.map((question) => (
                        <button key={question} type="button" className="sdk-question" disabled={!isLast || isBusy} onClick={() => setPrompt(`${prompt ? `${prompt.trimEnd()}\n\n` : ''}${question}\n`)}>
                          {question}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <span className="row wrap">
                    {isLast && undo ? (
                      <button type="button" className="btn btn-sm btn-ghost" onClick={undo}>
                        <Icon name="undo" size={13} />
                        {t('sdk.undo')}
                      </button>
                    ) : null}
                    <DownloadMenu choices={downloads(turn)} />
                    <span className="xs faint">{turn.model}</span>
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="sdk-examples">
          {examples.map((example) => (
            <button key={example} type="button" className="sdk-example" disabled={isBusy} onClick={() => setPrompt(example)}>
              {example}
            </button>
          ))}
        </div>
      )}
      {error ? <Notice tone="crit">{saidText(t, error)}</Notice> : null}
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <ClaudeTextarea
          className="input"
          rows={5}
          value={prompt}
          disabled={isBusy}
          placeholder={turns.length ? t('sdk.claude.more') : placeholder}
          aria-label={t('sdk.claude.what')}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              send();
            }
          }}
        />
        <ClaudeTextCount value={prompt} />
        <ReferenceField value={claude.reference} disabled={isBusy} onChange={claude.setReference} attachments={attachments} hint={t('sdk.claude.filesHint')} />
        <button type="submit" className="btn btn-primary" disabled={!canSend || overLimit(prompt) || overLimit(claude.reference)}>
          <Icon name={isBusy ? 'refresh' : 'assistant'} size={15} className={isBusy ? 'spin' : undefined} />
          {t(isBusy ? 'sdk.claude.working' : turns.length ? 'sdk.claude.change' : 'sdk.claude.build')}
        </button>
      </form>
    </DropArea>
  );
}
