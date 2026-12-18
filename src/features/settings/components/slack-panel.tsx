'use client';

import { useMemo, useState, useTransition } from 'react';
import { EFFORTS } from '@/core/claude/prompts';
import type { Effort } from '@/core/claude/prompts';
import type { SlackAccess, SlackConfig, SlackLanguage, SlackPreset, SlackScope } from '@/core/slack/model';
import { MAX_BOT_PURPOSE, PRESET_SHAPES, SLACK_ACCESS, SLACK_PRESETS, SLACK_SCOPES, slackManifest } from '@/core/slack/model';
import { useModelChoice } from '@/features/assistant/components/ask-claude';
import type { MessageKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { ConfirmButton, CopyButton, Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import { PasswordInput } from '@/shared/ui/password-input';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '../actions';
import { deleteSlackBotAction, saveSlackBotAction, testSlackBotAction } from '../slack-actions';
import { FormResultLine } from './form-result';

export interface SlackBotRow {
  id: string;
  name: string;
  enabled: boolean;
  config: SlackConfig;
  teamName: string | null;
  status: string;
  lastError: string | null;
  connectedAt: number | null;
  botTokenHint: string | null;
  appTokenHint: string | null;
  usedToday: number;
}

export interface SlackPanelData {
  bots: SlackBotRow[];
  projects: { id: string; name: string; slug: string }[];
  users: { id: string; name: string; email: string }[];
  jobsOn: boolean;
}

const STATUS_TONE: Record<string, 'ok' | 'warn' | 'crit' | 'muted'> = { connected: 'ok', connecting: 'warn', reconnecting: 'warn', error: 'crit', idle: 'muted' };
const STATUSES = ['connected', 'connecting', 'reconnecting', 'error', 'idle'] as const;

function splitList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
}

function mapText(map: Record<string, string>, projects: SlackPanelData['projects']): string {
  return Object.entries(map)
    .map(([channel, id]) => `${channel}=${projects.find((project) => project.id === id)?.slug ?? id}`)
    .join('\n');
}

function readMap(text: string, projects: SlackPanelData['projects']): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [channel, slug] = trimmed.split('=').map((part) => part.trim());
    const project = projects.find((item) => item.slug === slug || item.id === slug);
    if (!channel || !project) return null;
    out[channel.toUpperCase()] = project.id;
  }
  return out;
}

const BLANK: SlackConfig = {
  projectIds: [],
  defaultProjectId: null,
  channelProjects: {},
  channels: [],
  allowDms: true,
  userIds: [],
  scopes: [...SLACK_SCOPES],
  access: 'propose',
  dailyMessages: 300,
  userDailyMessages: 60,
  language: 'auto',
  purpose: '',
  model: null,
  effort: null,
};

interface Draft {
  name: string;
  config: SlackConfig;
}

function BotForm({ bot, draft, data, onDone }: { bot: SlackBotRow | null; draft?: Draft | null; data: SlackPanelData; onDone: () => void }) {
  const t = useTranslator();
  const choice = useModelChoice();
  const base = bot?.config ?? draft?.config ?? BLANK;
  const [name, setName] = useState(bot?.name ?? draft?.name ?? '');
  const [preset, setPreset] = useState<SlackPreset | null>(null);
  const [purpose, setPurpose] = useState(base.purpose);
  const [model, setModel] = useState(base.model ?? '');
  const [effort, setEffort] = useState<Effort | ''>(base.effort ?? '');
  const [enabled, setEnabled] = useState(bot?.enabled ?? true);
  const [botToken, setBotToken] = useState('');
  const [appToken, setAppToken] = useState('');
  const [projectIds, setProjectIds] = useState<string[]>(base.projectIds);
  const [defaultProjectId, setDefaultProjectId] = useState<string | null>(base.defaultProjectId);
  const [channels, setChannels] = useState(base.channels.join(', '));
  const [channelMap, setChannelMap] = useState(mapText(base.channelProjects, data.projects));
  const [allowDms, setAllowDms] = useState(base.allowDms);
  const [userIds, setUserIds] = useState<string[]>(base.userIds);
  const [scopes, setScopes] = useState<SlackScope[]>(base.scopes);
  const [access, setAccess] = useState<SlackAccess>(base.access);
  const [dailyMessages, setDailyMessages] = useState(base.dailyMessages);
  const [userDailyMessages, setUserDailyMessages] = useState(base.userDailyMessages);
  const [language, setLanguage] = useState<SlackLanguage>(base.language);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const toggle = <T,>(list: T[], item: T, on: boolean) => (on ? [...list.filter((value) => value !== item), item] : list.filter((value) => value !== item));

  const save = () =>
    start(async () => {
      const channelProjects = readMap(channelMap, data.projects);
      if (!channelProjects) {
        setResult({ error: 'slack.error.channelMap' });
        return;
      }
      const config: SlackConfig = {
        projectIds,
        defaultProjectId: defaultProjectId && projectIds.includes(defaultProjectId) ? defaultProjectId : null,
        channelProjects,
        channels: splitList(channels),
        allowDms,
        userIds,
        scopes,
        access,
        dailyMessages,
        userDailyMessages,
        language,
        purpose: purpose.trim(),
        model: model || null,
        effort: effort || null,
      };
      const saved = await saveSlackBotAction(bot?.id ?? null, { name, enabled, botToken, appToken, config });
      setResult(saved);
      if (saved && 'ok' in saved) {
        setBotToken('');
        setAppToken('');
        onDone();
      }
    });
  const test = () => start(async () => setResult(await testSlackBotAction(bot?.id ?? null, { botToken, appToken })));
  const applyPreset = (value: SlackPreset) => {
    const shape = PRESET_SHAPES[value];
    setPreset(value);
    setScopes([...shape.scopes]);
    setAccess(shape.access);
    setPurpose(value === 'general' ? '' : t(`slack.preset.${value}Purpose` as MessageKey));
    if (!name.trim() || (preset && name === t(`slack.preset.${preset}Name` as MessageKey))) setName(t(`slack.preset.${value}Name` as MessageKey));
  };
  const manifest = JSON.stringify(slackManifest(name || 'wizmoni', t('slack.manifest.description')), null, 2);

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {!bot ? (
        <fieldset className="slack-group slack-presets-field stack-xs">
          <legend className="label">{t('slack.preset.title')}</legend>
          <span className="hint">{t('slack.preset.hint')}</span>
          <div className="slack-presets">
            {SLACK_PRESETS.map((value) => (
              <button key={value} type="button" className={`slack-preset${preset === value ? ' is-on' : ''}`} aria-pressed={preset === value} onClick={() => applyPreset(value)}>
                <strong className="small">{t(`slack.preset.${value}Name` as MessageKey)}</strong>
                <span className="xs muted">{t(`slack.preset.${value}Hint` as MessageKey)}</span>
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="slack-name">{t('slack.field.name')}</label>
          <input id="slack-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="wizmoni" />
        </div>
        <div className="field">
          <span className="label">{t('slack.field.enabled')}</span>
          <label className="check">
            <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
            {t('slack.field.enabledHint')}
          </label>
        </div>
        <div className="field">
          <label htmlFor="slack-bot-token">{t('slack.field.botToken')}</label>
          <PasswordInput id="slack-bot-token" className="input mono" value={botToken} onChange={(event) => setBotToken(event.target.value)} autoComplete="off" placeholder={bot?.botTokenHint ? `${t('channel.keepSecret')} (${bot.botTokenHint})` : 'xoxb-…'} />
          <span className="hint">{t('slack.field.botTokenHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="slack-app-token">{t('slack.field.appToken')}</label>
          <PasswordInput id="slack-app-token" className="input mono" value={appToken} onChange={(event) => setAppToken(event.target.value)} autoComplete="off" placeholder={bot?.appTokenHint ? `${t('channel.keepSecret')} (${bot.appTokenHint})` : 'xapp-…'} />
          <span className="hint">{t('slack.field.appTokenHint')}</span>
        </div>
      </div>
      <div className="row wrap">
        <CopyButton text={manifest} label={t('slack.manifest.copyFor', { name: name.trim() || 'wizmoni' })} />
        <span className="hint">{t('slack.manifest.perBot')}</span>
      </div>

      <div className="field">
        <label htmlFor="slack-purpose">{t('slack.field.purpose')}</label>
        <textarea id="slack-purpose" className="input" rows={4} maxLength={MAX_BOT_PURPOSE} value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder={t('slack.field.purposePlaceholder')} />
        <span className="hint">{t('slack.field.purposeHint')}</span>
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="slack-model">{t('slack.field.model')}</label>
          <SelectBox id="slack-model" className="select" value={model} onChange={(event) => setModel(event.target.value)}>
            <option value="">{t('slack.field.modelDefault')}</option>
            {model && !choice.options.some((option) => option.id === model) ? <option value={model}>{model}</option> : null}
            {choice.options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('slack.field.modelHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="slack-effort">{t('slack.field.effort')}</label>
          <SelectBox id="slack-effort" className="select" value={effort} onChange={(event) => setEffort(event.target.value as Effort | '')}>
            <option value="">{t('slack.field.modelDefault')}</option>
            {EFFORTS.map((value) => (
              <option key={value} value={value}>
                {t(`settings.effort.${value}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </div>
      </div>

      <fieldset className="slack-group stack-xs">
        <legend className="label">{t('slack.field.projects')}</legend>
        <span className="hint">{t('slack.field.projectsHint')}</span>
        <div className="slack-checks">
          {data.projects.map((project) => (
            <label key={project.id} className="check">
              <input type="checkbox" checked={projectIds.includes(project.id)} onChange={(event) => setProjectIds(toggle(projectIds, project.id, event.target.checked))} />
              {project.name} <span className="mono small muted">{project.slug}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="slack-default">{t('slack.field.defaultProject')}</label>
          <SelectBox id="slack-default" className="select" value={defaultProjectId ?? ''} onChange={(event) => setDefaultProjectId(event.target.value || null)}>
            <option value="">{t('slack.field.defaultNone')}</option>
            {data.projects
              .filter((project) => projectIds.includes(project.id))
              .map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
          </SelectBox>
          <span className="hint">{t('slack.field.defaultHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="slack-channel-map">{t('slack.field.channelMap')}</label>
          <textarea id="slack-channel-map" className="input mono" rows={3} value={channelMap} onChange={(event) => setChannelMap(event.target.value)} placeholder="C0123ABCD=payments" spellCheck={false} />
          <span className="hint">{t('slack.field.channelMapHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="slack-channels">{t('slack.field.channels')}</label>
          <input id="slack-channels" className="input mono" value={channels} onChange={(event) => setChannels(event.target.value)} placeholder="C0123ABCD, C0456EFGH" spellCheck={false} />
          <span className="hint">{t('slack.field.channelsHint')}</span>
        </div>
        <div className="field">
          <span className="label">{t('slack.field.dms')}</span>
          <label className="check">
            <input type="checkbox" checked={allowDms} onChange={(event) => setAllowDms(event.target.checked)} />
            {t('slack.field.dmsHint')}
          </label>
        </div>
      </div>

      <fieldset className="slack-group stack-xs">
        <legend className="label">{t('slack.field.scopes')}</legend>
        <span className="hint">{t('slack.field.scopesHint')}</span>
        <div className="slack-checks">
          {SLACK_SCOPES.map((scope) => (
            <label key={scope} className="check" title={t(`slack.scope.${scope}Hint`)}>
              <input type="checkbox" checked={scopes.includes(scope)} onChange={(event) => setScopes(toggle(scopes, scope, event.target.checked))} />
              {t(`slack.scope.${scope}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="field">
        <span className="label">{t('slack.field.access')}</span>
        <Segmented<SlackAccess> value={access} onChange={setAccess} options={SLACK_ACCESS.map((value) => ({ value, label: t(`slack.access.${value}`) }))} />
        <span className="hint">{t(`slack.access.${access}Hint`)}</span>
      </div>

      <fieldset className="slack-group stack-xs">
        <legend className="label">{t('slack.field.users')}</legend>
        <span className="hint">{t('slack.field.usersHint')}</span>
        <div className="slack-checks">
          {data.users.map((user) => (
            <label key={user.id} className="check">
              <input type="checkbox" checked={userIds.includes(user.id)} onChange={(event) => setUserIds(toggle(userIds, user.id, event.target.checked))} />
              {user.name} <span className="small muted">{user.email}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="slack-daily">{t('slack.field.daily')}</label>
          <input id="slack-daily" className="input" type="number" min={1} max={100000} value={dailyMessages} onChange={(event) => setDailyMessages(Math.max(1, Math.min(100_000, Number(event.target.value) || 1)))} />
        </div>
        <div className="field">
          <label htmlFor="slack-user-daily">{t('slack.field.userDaily')}</label>
          <input id="slack-user-daily" className="input" type="number" min={1} max={10000} value={userDailyMessages} onChange={(event) => setUserDailyMessages(Math.max(1, Math.min(10_000, Number(event.target.value) || 1)))} />
        </div>
        <div className="field">
          <span className="label">{t('slack.field.language')}</span>
          <Segmented<SlackLanguage>
            value={language}
            onChange={setLanguage}
            options={[
              { value: 'auto', label: t('slack.language.auto') },
              { value: 'en', label: 'English' },
              { value: 'tr', label: 'Türkçe' },
            ]}
          />
        </div>
      </div>

      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {t('common.save')}
        </button>
        <button type="button" className="btn" disabled={pending} onClick={test}>
          {t('slack.test.run')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onDone}>
          {t('common.cancel')}
        </button>
      </div>
      <FormResultLine result={result} />
    </form>
  );
}

export function SlackPanel({ data }: { data: SlackPanelData }) {
  const t = useTranslator();
  const locale = useLocale();
  const [editing, setEditing] = useState<string | 'new' | null>(data.bots.length ? null : 'new');
  const [draft, setDraft] = useState<Draft | null>(null);
  const choice = useModelChoice();
  const modelName = (id: string) => choice.options.find((option) => option.id === id)?.name ?? id;
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const manifest = useMemo(() => JSON.stringify(slackManifest('wizmoni', t('slack.manifest.description')), null, 2), [t]);
  const projectName = (id: string) => data.projects.find((project) => project.id === id)?.name ?? id;

  return (
    <div className="stack">
      <Panel title={t('slack.title')} icon="message" actions={
          editing ? null : (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setDraft(null);
                setEditing('new');
              }}
            >
              {t('slack.add')}
            </button>
          )
        }
      >
        <p className="small muted">{t('slack.lede')}</p>
        {!data.jobsOn ? <p className="notice warn small">{t('slack.jobsOff')}</p> : null}
        {data.bots.length ? <p className="small muted">{t('slack.many')}</p> : null}
        {editing === 'new' ? <BotForm key={draft?.name ?? 'new'} bot={null} draft={draft} data={data} onDone={() => setEditing(null)} /> : null}
        {!data.bots.length && editing !== 'new' ? <Empty title={t('slack.empty')} /> : null}
        <div className="stack">
          {data.bots.map((bot) =>
            editing === bot.id ? (
              <BotForm key={bot.id} bot={bot} data={data} onDone={() => setEditing(null)} />
            ) : (
              <div key={bot.id} className="slack-bot stack-xs">
                <div className="row spread">
                  <div className="row">
                    <strong>{bot.name}</strong>
                    <Chip tone={bot.enabled ? (STATUS_TONE[bot.status] ?? 'muted') : 'muted'}>{bot.enabled ? t(`slack.status.${STATUSES.find((item) => item === bot.status) ?? 'idle'}`) : t('slack.status.off')}</Chip>
                    {bot.teamName ? <span className="small muted">{bot.teamName}</span> : null}
                  </div>
                  <div className="row">
                    <button type="button" className="btn btn-sm" onClick={() => setEditing(bot.id)}>
                      {t('common.edit')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      disabled={Boolean(editing)}
                      title={t('slack.duplicateHint')}
                      onClick={() => {
                        setDraft({ name: t('slack.copyName', { name: bot.name }).slice(0, 80), config: bot.config });
                        setEditing('new');
                      }}
                    >
                      {t('slack.duplicate')}
                    </button>
                    <ConfirmButton
                      small
                      variant="danger"
                      icon="trash"
                      label={t('common.delete')}
                      title={t('slack.deleteTitle', { name: bot.name })}
                      body={t('slack.deleteBody')}
                      confirmLabel={t('common.delete')}
                      disabled={pending}
                      onConfirm={() => start(async () => setResult(await deleteSlackBotAction(bot.id)))}
                    />
                  </div>
                </div>
                <div className="small muted">
                  {t('slack.summary', {
                    projects: bot.config.projectIds.map(projectName).join(', '),
                    access: t(`slack.access.${bot.config.access}`),
                    used: bot.usedToday,
                    limit: bot.config.dailyMessages,
                  })}
                </div>
                {bot.config.purpose ? <p className="small slack-bot-purpose">{bot.config.purpose}</p> : null}
                <div className="row wrap">
                  {bot.config.model || bot.config.effort ? (
                    <Chip tone="info">{[bot.config.model ? modelName(bot.config.model) : null, bot.config.effort ? t(`settings.effort.${bot.config.effort}` as MessageKey) : null].filter(Boolean).join(' · ')}</Chip>
                  ) : null}
                  {bot.config.scopes.map((scope) => (
                    <Chip key={scope}>{t(`slack.scope.${scope}`)}</Chip>
                  ))}
                </div>
                {bot.lastError ? <p className="notice crit small">{t('slack.lastError', { error: translateDynamic(locale, bot.lastError, undefined, bot.lastError) })}</p> : null}
              </div>
            ),
          )}
        </div>
        <FormResultLine result={result} />
      </Panel>

      <Panel title={t('slack.setup.title')} icon="book">
        <ol className="small stack-xs">
          <li>{t('slack.setup.step1')}</li>
          <li>{t('slack.setup.step2')}</li>
          <li>{t('slack.setup.step3')}</li>
          <li>{t('slack.setup.step4')}</li>
          <li>{t('slack.setup.step5')}</li>
        </ol>
        <div className="row spread">
          <span className="label">{t('slack.manifest.title')}</span>
          <CopyButton text={manifest} label={t('slack.manifest.copy')} />
        </div>
        <pre className="code small">{manifest}</pre>
      </Panel>
    </div>
  );
}
