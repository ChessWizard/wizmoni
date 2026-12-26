'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { ConflictSuggestion } from '@/core/delivery/conflicts';
import type { MergeChunk, Resolution, ResolutionChoice } from '@/core/delivery/merge';
import { applyResolutions, lineText, markerBlocks, markerLines, resolvedLines, withEol, withMarkers } from '@/core/delivery/merge';
import { useAllowed } from '@/features/access/components/access-provider';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import type { ConflictFileView, ConflictView } from '@/services/delivery/conflicts';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import type { LineMark } from '@/shared/ui/code-editor';
import { CodeEditor } from '@/shared/ui/code-editor';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { ButtonLink, Chip, Notice, Panel } from '@/shared/ui/primitives';
import { resolveConflictsAction, suggestConflictsAction } from '../actions';
import { useErrorText } from './delivery-parts';
import { settled } from '@/features/assistant/deferred';

type Conflict = Extract<MergeChunk, { kind: 'conflict' }>;
type Advice = ConflictSuggestion['files'][number]['conflicts'][number];

const CONFIDENCE_TONE: Record<Advice['confidence'], Tone> = { low: 'warn', medium: 'info', high: 'ok' };

function show(lines: readonly string[]): string {
  return lines.map(lineText).join('\n');
}

function conflictIndexes(chunks: readonly MergeChunk[]): number[] {
  const out: number[] = [];
  let next = 0;
  for (const chunk of chunks) {
    out.push(chunk.kind === 'conflict' ? next : -1);
    if (chunk.kind === 'conflict') next += 1;
  }
  return out;
}

function StableBlock({ lines, first, last }: { lines: string[]; first: boolean; last: boolean }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  const head = first ? 0 : 3;
  const tail = last ? 0 : 3;
  if (open || lines.length <= head + tail + 2) return <pre className="conflict-stable">{show(lines)}</pre>;
  return (
    <div className="conflict-stable-wrap">
      {head ? <pre className="conflict-stable">{show(lines.slice(0, head))}</pre> : null}
      <button type="button" className="conflict-fold" onClick={() => setOpen(true)}>
        {t('delivery.conflict.folded', { count: lines.length - head - tail })}
      </button>
      {tail ? <pre className="conflict-stable">{show(lines.slice(lines.length - tail))}</pre> : null}
    </div>
  );
}

function ConflictCard({
  chunk,
  index,
  labels,
  value,
  advice,
  onChange,
}: {
  chunk: Conflict;
  index: number;
  labels: { ours: string; theirs: string };
  value: Resolution | null;
  advice: Advice | null;
  onChange: (next: Resolution | null) => void;
}) {
  const t = useTranslator();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [showBase, setShowBase] = useState(false);
  const choose = (choice: ResolutionChoice) => onChange({ choice });
  const startEdit = () => {
    setDraft(resolvedLines(chunk, value ?? { choice: 'oursThenTheirs' }).join(''));
    setEditing(true);
  };
  const empty = t('delivery.conflict.emptySide');
  return (
    <div className={`conflict-card${value ? ' is-resolved' : ''}`} id={`conflict-${index}`}>
      <div className="row spread wrap" style={{ gap: 8 }}>
        <strong className="small">{t('delivery.conflict.card', { index: index + 1 })}</strong>
        {value ? <Chip tone="ok">{t(`delivery.conflict.choice.${value.choice}` as MessageKey)}</Chip> : <Chip tone="warn">{t('delivery.conflict.unresolved')}</Chip>}
      </div>
      <div className="conflict-sides">
        <div className={`conflict-side is-ours${value?.choice === 'ours' ? ' is-picked' : ''}`}>
          <div className="xs muted">{t('delivery.conflict.ours', { branch: labels.ours })}</div>
          <pre>{chunk.ours.length ? show(chunk.ours) : empty}</pre>
          <button type="button" className="btn btn-sm" onClick={() => choose('ours')}>
            {t('delivery.conflict.takeOurs')}
          </button>
        </div>
        <div className={`conflict-side is-theirs${value?.choice === 'theirs' ? ' is-picked' : ''}`}>
          <div className="xs muted">{t('delivery.conflict.theirs', { branch: labels.theirs })}</div>
          <pre>{chunk.theirs.length ? show(chunk.theirs) : empty}</pre>
          <button type="button" className="btn btn-sm" onClick={() => choose('theirs')}>
            {t('delivery.conflict.takeTheirs')}
          </button>
        </div>
      </div>
      {showBase ? (
        <div className="conflict-side is-base">
          <div className="xs muted">{t('delivery.conflict.base')}</div>
          <pre>{chunk.base.length ? show(chunk.base) : empty}</pre>
        </div>
      ) : null}
      <div className="row wrap" style={{ gap: 6 }}>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => choose('oursThenTheirs')}>
          {t('delivery.conflict.oursThenTheirs')}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => choose('theirsThenOurs')}>
          {t('delivery.conflict.theirsThenOurs')}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={startEdit}>
          <Icon name="edit" size={13} />
          {t('delivery.conflict.edit')}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowBase((current) => !current)}>
          {showBase ? t('delivery.conflict.hideBase') : t('delivery.conflict.showBase')}
        </button>
        {value ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(null)}>
            {t('delivery.conflict.clear')}
          </button>
        ) : null}
      </div>
      {advice ? (
        <div className="conflict-advice">
          <div className="row wrap" style={{ gap: 6 }}>
            <Icon name="assistant" size={14} />
            <strong className="small">{t('delivery.conflict.claudeSays', { choice: t(`delivery.conflict.choice.${advice.choice}` as MessageKey) })}</strong>
            <Chip tone={CONFIDENCE_TONE[advice.confidence]}>{t(`delivery.diagnosis.confidence.${advice.confidence}` as MessageKey)}</Chip>
          </div>
          <div className="small">{advice.explanation}</div>
          {advice.choice === 'custom' ? <pre className="conflict-preview">{advice.text.replace(/\n$/, '')}</pre> : null}
          <div>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onChange(advice.choice === 'custom' ? { choice: 'custom', text: withEol(advice.text, chunk) } : { choice: advice.choice })}>
              {t('delivery.conflict.useAdvice')}
            </button>
          </div>
        </div>
      ) : null}
      {editing ? (
        <div className="stack" style={{ gap: 6 }}>
          <CodeEditor value={draft} onChange={setDraft} label={t('delivery.conflict.editLabel', { index: index + 1 })} minLines={4} maxLines={18} />
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                onChange({ choice: 'custom', text: withEol(draft, chunk) });
                setEditing(false);
              }}
            >
              {t('delivery.conflict.useEdit')}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : value ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="xs muted">{t('delivery.conflict.result')}</span>
          <pre className="conflict-preview">{show(resolvedLines(chunk, value)) || t('delivery.conflict.emptyResult')}</pre>
        </div>
      ) : null}
    </div>
  );
}

function FileResolver({
  file,
  labels,
  values,
  advice,
  mode,
  text,
  onMode,
  onText,
  onChange,
}: {
  file: ConflictFileView;
  labels: { ours: string; theirs: string };
  values: (Resolution | null)[];
  advice: Advice[];
  mode: 'guided' | 'full';
  text: string | null;
  onMode: (mode: 'guided' | 'full') => void;
  onText: (text: string) => void;
  onChange: (index: number, next: Resolution | null) => void;
}) {
  const t = useTranslator();
  const [focus, setFocus] = useState<{ line: number; nonce: number } | null>(null);
  const full = text ?? withMarkers(file.chunks, labels, values);
  const markers = useMemo(() => (mode === 'full' ? markerLines(full) : []), [mode, full]);
  const marks = useMemo(() => new Map<number, LineMark>(markers.map((line) => [line, 'conflict'])), [markers]);
  const indexes = useMemo(() => conflictIndexes(file.chunks), [file.chunks]);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row spread wrap" style={{ gap: 8 }}>
        <span className="mono small">{file.path}</span>
        <Segmented
          value={mode}
          onChange={(next) => {
            if (next === 'full' && text === null) onText(withMarkers(file.chunks, labels, values));
            onMode(next);
          }}
          options={[
            { value: 'guided', label: t('delivery.conflict.mode.guided') },
            { value: 'full', label: t('delivery.conflict.mode.full') },
          ]}
        />
      </div>
      {mode === 'full' ? (
        <div className="stack" style={{ gap: 8 }}>
          <p className="xs muted" style={{ margin: 0 }}>
            {t('delivery.conflict.fullLede', { ours: labels.ours, theirs: labels.theirs })}
          </p>
          <CodeEditor value={full} onChange={onText} marks={marks} focus={focus} label={t('delivery.conflict.fullLabel', { path: file.path })} minLines={18} maxLines={40} />
          <div className="row wrap" style={{ gap: 8 }}>
            {markers.length ? (
              <>
                <span className="xs conflict-left">{t('delivery.conflict.markersLeft', { count: markers.length })}</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFocus({ line: markers[0], nonce: Date.now() })}>
                  {t('delivery.conflict.nextMarker')}
                </button>
              </>
            ) : (
              <span className="row xs conflict-done" style={{ gap: 4 }}>
                <Icon name="check" size={13} />
                {t('delivery.conflict.noMarkers')}
              </span>
            )}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onText(withMarkers(file.chunks, labels, values))}>
              {t('delivery.conflict.resetFull')}
            </button>
          </div>
        </div>
      ) : (
        <div className="conflict-file">
          {text !== null ? <Notice tone="warn">{t('delivery.conflict.fullIgnored')}</Notice> : null}
          {file.chunks.map((chunk, position) => {
            if (chunk.kind === 'stable') return <StableBlock key={position} lines={chunk.lines} first={position === 0} last={position === file.chunks.length - 1} />;
            const index = indexes[position];
            return <ConflictCard key={position} chunk={chunk} index={index} labels={labels} value={values[index] ?? null} advice={advice.find((item) => item.index === index) ?? null} onChange={(next) => onChange(index, next)} />;
          })}
        </div>
      )}
    </div>
  );
}

export function ConflictResolver({ project, view }: { project: { id: string; slug: string }; view: ConflictView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const errorText = useErrorText();
  const labels = { ours: view.head.ref, theirs: view.base.ref };
  const conflicted = view.files.filter((file) => file.state === 'conflict');
  const clean = view.files.filter((file) => file.state === 'clean');
  const blocked = view.files.filter((file) => file.state === 'unsupported');
  const deleted = view.files.filter((file) => file.state === 'deleted');
  const [selected, setSelected] = useState(conflicted[0]?.path ?? null);
  const [values, setValues] = useState<Record<string, (Resolution | null)[]>>(() => Object.fromEntries(conflicted.map((file) => [file.path, Array.from({ length: file.conflicts }, () => null)])));
  const [modes, setModes] = useState<Record<string, 'guided' | 'full'>>({});
  const [texts, setTexts] = useState<Record<string, string | null>>({});
  const [advice, setAdvice] = useState<{ byFile: Record<string, Advice[]>; summary: string; model: string; omitted: string[] } | null>(null);
  const choice = useModelChoice(project.id, 'conflicts');
  const [pick, setPick] = useModelPick(choice);
  const [asking, startAsk] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState(view.message);
  const [done, setDone] = useState<{ sha: string; url: string | null } | null>(null);
  const pullHref = `/p/${project.slug}/delivery/pull/${view.repository.id}/${view.number}`;

  const outcome = (file: ConflictFileView) => {
    if (modes[file.path] === 'full') {
      const text = texts[file.path] ?? withMarkers(file.chunks, labels, values[file.path] ?? []);
      return { text, open: markerLines(text).length ? Math.min(file.conflicts, Math.max(1, markerBlocks(text))) : 0 };
    }
    const applied = applyResolutions(file.chunks, values[file.path] ?? []);
    return { text: applied.text, open: applied.unresolved };
  };
  const status = conflicted.map((file) => ({ file, ...outcome(file) }));
  const open = status.reduce((sum, item) => sum + item.open, 0);
  const total = conflicted.reduce((sum, file) => sum + file.conflicts, 0);
  const ready = allowed('delivery.pulls.conflicts') && !blocked.length && open === 0 && Boolean(message.trim()) && !done;
  const current = conflicted.find((file) => file.path === selected) ?? null;

  const setValue = (path: string, index: number, next: Resolution | null) =>
    setValues((all) => {
      const list = [...(all[path] ?? [])];
      list[index] = next;
      return { ...all, [path]: list };
    });

  const ask = () => {
    setError(null);
    startAsk(async () => {
      const result = await suggestConflictsAction(project.id, view.repository.id, view.number, pick).then((first) => settled(first)).catch(() => ({ error: 'delivery.conflict.error.claude' }));
      if ('error' in result) {
        setError(result.error);
        return;
      }
      if (result.headSha !== view.head.sha || result.baseSha !== view.base.sha) {
        setError('delivery.conflict.error.moved');
        return;
      }
      setAdvice({ byFile: Object.fromEntries(result.suggestion.files.map((file) => [file.path, file.conflicts])), summary: result.suggestion.summary, model: result.model, omitted: result.omitted });
    });
  };

  const applyAll = () => {
    if (!advice) return;
    setValues((all) => {
      const next = { ...all };
      for (const file of conflicted) {
        const list = [...(next[file.path] ?? [])];
        for (const item of advice.byFile[file.path] ?? []) {
          const chunk = file.chunks.filter((entry): entry is Conflict => entry.kind === 'conflict')[item.index];
          if (!chunk || list[item.index]) continue;
          list[item.index] = item.choice === 'custom' ? { choice: 'custom', text: withEol(item.text, chunk) } : { choice: item.choice };
        }
        next[file.path] = list;
      }
      return next;
    });
  };

  const commit = async () => {
    const result = await resolveConflictsAction(project.id, {
      repositoryId: view.repository.id,
      number: view.number,
      headSha: view.head.sha,
      baseSha: view.base.sha,
      message,
      files: status.map((item) => ({ path: item.file.path, content: item.text })),
    });
    if ('error' in result) throw new Error(result.detail ? `${errorText(result.error)} — ${result.detail}` : errorText(result.error));
    setDone({ sha: result.sha, url: result.url });
    router.refresh();
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Notice>
        <div className="stack" style={{ gap: 4 }}>
          <strong>{t('delivery.conflict.what', { ours: labels.ours, theirs: labels.theirs })}</strong>
          <span className="small">{t('delivery.conflict.how')}</span>
        </div>
      </Notice>
      <div className="row wrap" style={{ gap: 6 }}>
        <Chip tone={open ? 'warn' : 'ok'}>{t('delivery.conflict.progress', { done: total - open, total })}</Chip>
        <Chip>{t('delivery.conflict.files', { count: conflicted.length })}</Chip>
        {clean.length ? <Chip tone="ok">{t('delivery.conflict.cleanCount', { count: clean.length })}</Chip> : null}
        {view.baseOnly ? <Chip tone="info">{t('delivery.conflict.baseOnly', { count: view.baseOnly, branch: labels.theirs })}</Chip> : null}
        {deleted.length ? <Chip>{t('delivery.conflict.deletedCount', { count: deleted.length })}</Chip> : null}
      </div>
      {blocked.length ? (
        <Notice tone="crit">
          <div className="stack" style={{ gap: 4 }}>
            <strong>{t('delivery.conflict.blockedTitle')}</strong>
            <ul className="delivery-help-list small">
              {blocked.map((file) => (
                <li key={file.path}>
                  <span className="mono">{file.path}</span> — {t(`delivery.conflict.reason.${file.reason ?? 'unreadable'}` as MessageKey)}
                </li>
              ))}
            </ul>
            <span className="xs">{t('delivery.conflict.blockedHint')}</span>
          </div>
        </Notice>
      ) : null}
      <div className="conflict-layout">
        <div className="stack" style={{ gap: 12, minWidth: 0 }}>
          <Panel title={t('delivery.conflict.fileList')} icon="layers">
            <div className="workflow-files" style={{ maxHeight: 'none' }}>
              {status.map((item) => (
                <button key={item.file.path} type="button" className={`workflow-file conflict-file-pick${item.file.path === selected ? ' is-on' : ''}`} onClick={() => setSelected(item.file.path)}>
                  <Icon name={item.open ? 'alert' : 'check'} size={13} />
                  <span className="mono xs trunc" title={item.file.path}>
                    {item.file.path}
                  </span>
                  <span className="xs faint">{item.open ? t('delivery.conflict.left', { count: item.open }) : t('delivery.conflict.ready')}</span>
                </button>
              ))}
            </div>
            {clean.length ? (
              <details className="conflict-clean">
                <summary className="xs muted">{t('delivery.conflict.cleanList', { count: clean.length })}</summary>
                <ul className="delivery-help-list xs mono">
                  {clean.map((file) => (
                    <li key={file.path}>{file.path}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </Panel>
          {allowed('delivery.pulls.claude') ? (
            <Panel
              title={
                <span className="row" style={{ gap: 6 }}>
                  {t('delivery.conflict.claude')}
                  <HelpTip label={t('delivery.help.aria')}>{t('delivery.conflict.claudeHelp')}</HelpTip>
                </span>
              }
              icon="assistant"
            >
              <div className="stack" style={{ gap: 8 }}>
                <ModelPicker choice={choice} value={pick} onChange={setPick} />
                <button type="button" className="btn btn-sm btn-primary" disabled={asking || !conflicted.length} onClick={ask}>
                  <Icon name={asking ? 'refresh' : 'assistant'} size={13} className={asking ? 'spin' : undefined} />
                  {advice ? t('delivery.conflict.claudeAgain') : t('delivery.conflict.claudeRun')}
                </button>
                {asking ? <Notice>{t('delivery.conflict.claudeRunning')}</Notice> : null}
                {error ? <Notice tone="crit">{errorText(error)}</Notice> : null}
                {advice ? (
                  <div className="stack" style={{ gap: 6 }}>
                    <p className="small" style={{ margin: 0 }}>
                      <InlineMarkdown text={advice.summary} />
                    </p>
                    {advice.omitted.length ? <span className="xs muted">{t('delivery.conflict.omitted', { files: advice.omitted.join(', ') })}</span> : null}
                    <button type="button" className="btn btn-sm" onClick={applyAll}>
                      {t('delivery.conflict.applyAll')}
                    </button>
                    <span className="xs faint">{t('delivery.conflict.claudeModel', { model: advice.model })}</span>
                  </div>
                ) : null}
              </div>
            </Panel>
          ) : null}
        </div>
        <div className="stack" style={{ gap: 12, minWidth: 0 }}>
          <Panel title={current ? t('delivery.conflict.fileTitle', { path: current.path.split('/').pop() ?? current.path }) : t('delivery.conflict.noFiles')} icon="code">
            {current ? (
              <FileResolver
                key={current.path}
                file={current}
                labels={labels}
                values={values[current.path] ?? []}
                advice={advice?.byFile[current.path] ?? []}
                mode={modes[current.path] ?? 'guided'}
                text={texts[current.path] ?? null}
                onMode={(next) => setModes((all) => ({ ...all, [current.path]: next }))}
                onText={(next) => setTexts((all) => ({ ...all, [current.path]: next }))}
                onChange={(index, next) => setValue(current.path, index, next)}
              />
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                {t('delivery.conflict.nothingToResolve')}
              </p>
            )}
          </Panel>
          <Panel title={t('delivery.conflict.commitTitle')} icon="upload">
            <div className="stack" style={{ gap: 10 }}>
              <label className="stack" style={{ gap: 4 }}>
                <span className="xs muted">{t('delivery.workflow.commitMessage')}</span>
                <input className="input" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={500} />
              </label>
              {open ? <span className="xs muted">{t('delivery.conflict.openLeft', { count: open })}</span> : null}
              {!allowed('delivery.pulls.conflicts') ? <Notice>{t('delivery.conflict.needsOperate')}</Notice> : null}
              <ConfirmButton
                variant="primary"
                icon="split"
                label={t('delivery.conflict.commit')}
                title={t('delivery.conflict.confirmTitle')}
                body={t('delivery.conflict.confirmBody', { ours: labels.ours, theirs: labels.theirs, files: conflicted.length + clean.length + view.baseOnly })}
                confirmLabel={t('delivery.conflict.commit')}
                disabled={!ready}
                onConfirm={commit}
              />
              {done ? (
                <Notice tone="ok">
                  <div className="stack" style={{ gap: 4 }}>
                    <strong>{t('delivery.conflict.done', { sha: done.sha.slice(0, 7), branch: labels.ours })}</strong>
                    <div className="row wrap" style={{ gap: 10 }}>
                      <ButtonLink href={pullHref} small icon="split">
                        {t('delivery.conflict.backToPull')}
                      </ButtonLink>
                      {done.url ? (
                        <a className="xs" href={done.url} target="_blank" rel="noreferrer">
                          {t('delivery.log.onGitHub')}
                        </a>
                      ) : null}
                    </div>
                  </div>
                </Notice>
              ) : null}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
