'use client';

import Link from 'next/link';
import type { DragEvent } from 'react';
import { useRef, useState, useTransition } from 'react';
import { BOT_NAME_MAX } from '@/core/bots/model';
import type { BotFile, BotPart, FileChannel, FileProblem } from '@/core/bots/transfer';
import { BOT_PARTS, IMPORT_FEATURE, MAX_BOT_FILE_BYTES, fileSecrets, partCounts, readBotFile } from '@/core/bots/transfer';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ImportNote, ImportPlan } from '@/services/bots/transfer';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { PasswordInput } from '@/shared/ui/password-input';
import { ButtonLink, Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { importPlanAction } from '../transfer-actions';
import type { PartRow } from './bot-parts';
import { BotParts } from './bot-parts';

interface Loaded {
  bot: BotFile;
  text: string;
  plan: ImportPlan & { mayGrant: boolean };
}

interface Made {
  id: string;
  name: string;
  notes: ImportNote[];
}

type Problem = FileProblem | null;

async function send(text: string, choices: object): Promise<Made | FileProblem> {
  let reply: Response;
  try {
    reply = await fetch(withBasePath('/api/bots/import'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: `{"choices":${JSON.stringify(choices)},"file":${text}}` });
  } catch {
    return { error: 'bots.transfer.error.network' };
  }
  const answer = (await reply.json().catch(() => null)) as Made | FileProblem | null;
  if (answer) return answer;
  return { error: reply.status === 413 ? 'bots.transfer.error.proxy' : 'bots.transfer.error.failed' };
}

export function BotImport() {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const allowed = useAllowed();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [name, setName] = useState('');
  const [parts, setParts] = useState<BotPart[]>([]);
  const [publish, setPublish] = useState(true);
  const [projects, setProjects] = useState<Record<string, string>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [made, setMade] = useState<Made | null>(null);
  const [pending, start] = useTransition();

  const said = (item: FileProblem) => translateDynamic(locale, item.error, item.params, t('bots.transfer.error.failed'));
  const blockOf = (part: BotPart, plan: Loaded['plan']): string | null => {
    if (part === 'access') return plan.mayGrant ? null : t('bots.error.grantsAdmin');
    return allowed(IMPORT_FEATURE[part]) ? null : t('bots.transfer.forbidden');
  };

  const load = (file: File | undefined) => {
    if (!file) return;
    start(async () => {
      setProblem(null);
      setMade(null);
      if (file.size > MAX_BOT_FILE_BYTES) {
        setProblem({ error: 'bots.transfer.error.size', params: { limit: MAX_BOT_FILE_BYTES / 1_000_000 } });
        return;
      }
      const text = (await file.text()).replace(/^\uFEFF/, '');
      const read = readBotFile(text);
      if (input.current) input.current.value = '';
      if ('error' in read) {
        setProblem(read);
        return;
      }
      const plan = await importPlanAction({ name: read.file.bot.name, projects: read.file.access.map((entry) => entry.project) });
      if ('error' in plan) {
        setProblem(plan);
        return;
      }
      const counts = partCounts(read.file);
      setLoaded({ bot: read.file, text, plan });
      setName(plan.name);
      setParts(BOT_PARTS.filter((part) => counts[part] > 0 && !blockOf(part, plan)));
      setPublish(true);
      setProjects(Object.fromEntries(plan.projects.map((item) => [item.slug, item.match ?? ''])));
      setSecrets({});
    });
  };

  const create = () => {
    if (!loaded) return;
    start(async () => {
      setProblem(null);
      const answer = await send(loaded.text, { name: name.trim(), parts, publish, projects, secrets });
      if ('error' in answer) setProblem(answer);
      else {
        setMade(answer);
        setLoaded(null);
      }
    });
  };

  if (made) return <Imported made={made} />;

  if (!loaded) {
    return (
      <Panel title={t('bots.transfer.fileTitle')} icon="upload">
        <div className="stack">
          <label
            className={over ? 'drop is-over' : 'drop'}
            onDragOver={(event: DragEvent<HTMLLabelElement>) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              load(event.dataTransfer.files?.[0]);
            }}
          >
            <input ref={input} type="file" accept="application/json,.json" className="drop-input" disabled={pending} onChange={(event) => load(event.target.files?.[0])} />
            <span className="drop-preview" aria-hidden="true">
              <Icon name={pending ? 'refresh' : 'upload'} size={20} className={pending ? 'spin' : undefined} />
            </span>
            <span className="drop-text">
              <span className="drop-main">{t('bots.transfer.pick')}</span>
              <span className="drop-hint">{t('bots.transfer.pickHint')}</span>
            </span>
          </label>
          {problem ? <p className="error-text small">{said(problem)}</p> : null}
        </div>
      </Panel>
    );
  }

  const { bot, plan } = loaded;
  const counts = partCounts(bot);
  const published = bot.flows.filter((flow) => flow.published !== false).length;
  const channelName = (channel: FileChannel) => [t(`bots.provider.${channel.provider}`), channel.label].filter(Boolean).join(' ');
  const hints: Record<BotPart, string> = {
    knowledge: t('bots.transfer.partHint.knowledge'),
    sources: t('bots.transfer.sourcesAgain'),
    flows: published ? t('bots.transfer.flowsPublished', { count: published }) : t('bots.transfer.partHint.flows'),
    channels: `${bot.channels.map(channelName).join(', ')}. ${t('bots.transfer.channelsKeys')}`,
    access: t('bots.transfer.partHint.access'),
    people: t('bots.transfer.partHint.people'),
  };
  const rows: PartRow[] = BOT_PARTS.map((part) => ({ part, count: counts[part] || null, hint: hints[part], blocked: counts[part] ? blockOf(part, plan) : t('bots.transfer.absent') }));
  const names = parts.includes('flows') ? fileSecrets(bot.flows) : [];
  const taken = Object.values(projects).filter(Boolean);
  const twice = new Set(taken).size !== taken.length;

  return (
    <Panel
      title={bot.bot.name}
      icon="bot"
      actions={
        <button type="button" className="btn btn-sm" disabled={pending} onClick={() => (setLoaded(null), setProblem(null))}>
          {t('bots.transfer.another')}
        </button>
      }
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <div className="row wrap">
          <Chip tone="accent">{t(`bots.purpose.${bot.bot.purpose}`)}</Chip>
          <Chip tone={bot.bot.audience === 'external' ? 'warn' : 'info'}>{t(`bots.audience.${bot.bot.audience}`)}</Chip>
          {Date.parse(bot.exportedAt) ? <span className="xs muted">{t('bots.transfer.exportedAt', { time: format.dateTime(Date.parse(bot.exportedAt)) })}</span> : null}
        </div>
        <div className="field">
          <label htmlFor="bot-import-name">{t('bots.field.name')}</label>
          <input id="bot-import-name" className="input" value={name} maxLength={BOT_NAME_MAX} required disabled={pending} onChange={(event) => setName(event.target.value)} />
          {plan.name !== bot.bot.name ? <span className="hint">{t('bots.transfer.nameTaken', { name: bot.bot.name })}</span> : null}
        </div>
        <BotParts label={t('bots.transfer.what')} rows={rows} chosen={parts} disabled={pending} onChange={setParts} />
        {parts.includes('access') ? (
          <fieldset className="bot-parts">
            <legend>{t('bots.transfer.projects')}</legend>
            <p className="hint">{t('bots.transfer.projectsHint')}</p>
            {bot.access.map((entry) => (
              <div key={entry.project.slug} className="bot-map">
                <span className="trunc" title={entry.project.slug}>
                  {entry.project.name || entry.project.slug}
                </span>
                <Icon name="chevron" size={14} />
                <SelectBox
                  className="select"
                  aria-label={t('bots.transfer.projectFor', { name: entry.project.name || entry.project.slug })}
                  value={projects[entry.project.slug] ?? ''}
                  disabled={pending}
                  onChange={(event) => setProjects((current) => ({ ...current, [entry.project.slug]: event.target.value }))}
                >
                  <option value="">{t('bots.transfer.noProject')}</option>
                  {plan.options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </SelectBox>
              </div>
            ))}
            {twice ? <p className="error-text small">{t('bots.error.duplicateProject')}</p> : null}
          </fieldset>
        ) : null}
        {parts.includes('flows') && published && allowed('bots.flows.publish') ? (
          <div className="field">
            <label className="check">
              <input type="checkbox" checked={publish} disabled={pending} onChange={(event) => setPublish(event.target.checked)} />
              {t('bots.transfer.publish')}
            </label>
            <span className="hint">{t('bots.transfer.publishHint')}</span>
          </div>
        ) : null}
        {names.length && allowed('bots.flows.secrets') ? (
          <fieldset className="bot-parts">
            <legend>{t('bots.transfer.secrets')}</legend>
            <p className="hint">{t('bots.transfer.secretsHint')}</p>
            <div className="form-grid">
              {names.map((secret) => (
                <div key={secret} className="field">
                  <label htmlFor={`bot-secret-${secret}`} className="mono">
                    {secret}
                  </label>
                  <PasswordInput id={`bot-secret-${secret}`} className="input mono" autoComplete="off" value={secrets[secret] ?? ''} disabled={pending} onChange={(event) => setSecrets((current) => ({ ...current, [secret]: event.target.value }))} />
                </div>
              ))}
            </div>
          </fieldset>
        ) : null}
        <Notice tone="info">{t('bots.transfer.comesOff')}</Notice>
        <div className="row wrap">
          <button type="submit" className="btn btn-primary" disabled={pending || twice || !name.trim()}>
            <Icon name={pending ? 'refresh' : 'plus'} size={15} className={pending ? 'spin' : undefined} />
            {t('bots.transfer.create')}
          </button>
          {problem ? <p className="error-text small">{said(problem)}</p> : null}
        </div>
      </form>
    </Panel>
  );
}

function Imported({ made }: { made: Made }) {
  const t = useTranslator();
  const locale = useLocale();
  return (
    <Panel title={t('bots.transfer.done', { name: made.name })} icon="check">
      <div className="stack">
        <p className="small muted">{t(made.notes.length ? 'bots.transfer.doneBody' : 'bots.transfer.doneClean')}</p>
        {made.notes.length ? (
          <ul className="bot-checklist">
            {made.notes.map((note, index) => (
              <li key={`${note.key}-${index}`}>
                <Icon name="alert" size={15} style={{ color: 'var(--warn)', flex: 'none' }} />
                <Link href={`/bots/${made.id}?tab=${note.tab}`} className="small">
                  {translateDynamic(locale, note.key, note.params, note.key)}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="row wrap">
          <ButtonLink href={`/bots/${made.id}`} variant="primary" icon="bot">
            {t('bots.transfer.goTo')}
          </ButtonLink>
        </div>
      </div>
    </Panel>
  );
}
