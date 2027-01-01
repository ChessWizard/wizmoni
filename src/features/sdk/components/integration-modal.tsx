'use client';

import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import type { FileAbout, Integration, PackageManager, PageTechnology, ServerTechnology, SessionServer } from '@/core/sdk/integrate';
import { BOTH_KINDS, OWN_DESIGNS, PACKAGE_MANAGERS, PAGE_TECHNOLOGIES, SCRIPT_SOURCES, SERVER_TECHNOLOGIES, SESSION_SERVERS, USUAL_SESSION, WITHOUT_BUNDLER, promptOf } from '@/core/sdk/integrate';
import { said } from '@/core/sdk/manifest';
import type { KeysInHand } from '@/core/sdk/ready';
import { NO_KEYS, openPoints, readyPoints } from '@/core/sdk/ready';
import type { SdkSubject, Target } from '@/core/sdk/setup';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadBlob, downloadText } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { DownloadMenu } from '@/shared/ui/download-menu';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { CodeBlock } from '@/shared/ui/rich/code-block';
import { SelectBox } from '@/shared/ui/select-box';
import type { Use } from '../lib/integration';
import { canBeAddress, connectionOf, integrationOf, isAddress, isOnNpm, needsOf, noteText, packedFiles, pageOf, toldOf, toldStep } from '../lib/integration';
import type { OpenedSdk } from '../lib/load';
import { loadScripts } from '../lib/load';
import { useReady } from '../lib/use-ready';
import type { ShownFile } from './file-viewer';
import { FileViewer } from './file-viewer';
import { BotPicker, versionName } from './pickers';
import { ReadyList } from './ready-list';
import { TechMark } from './tech-mark';

type Tab = 'connect' | 'steps' | 'files' | 'agent';

const FILE_ICON: Record<FileAbout, IconName> = { chat: 'message', use: 'code', design: 'palette', style: 'palette', types: 'file', session: 'identity', env: 'key', plugin: 'braces', page: 'browser', screen: 'phoneScreen', script: 'package', call: 'send', snippet: 'book' };

interface IntegrationProps {
  sdk: OpenedSdk;
  use: Use;
  target: Target;
  onTarget: (target: Target) => void;
  bots: readonly SdkSubject[];
  botId: string | null;
  onBot: (id: string | null) => void;
  onClose: () => void;
}

/** How what was made gets into a site or a program: what has to be there, the steps, and every file as it has to be. */
export function IntegrationModal({ sdk, use, target, onTarget, bots, botId, onBot, onClose }: IntegrationProps) {
  const t = useTranslator();
  const locale = useLocale();
  const { ready, refresh } = useReady(botId);
  const [keys, setKeys] = useState<KeysInHand>(NO_KEYS);
  const [tab, setTab] = useState<Tab>('steps');
  const [file, setFile] = useState<string | null>(null);
  const { version } = sdk.choice;
  const connection = useMemo(() => connectionOf(ready, keys), [ready, keys]);
  const integration = useMemo(() => integrationOf(sdk, use, target, connection, keys.secretKey), [sdk, use, target, connection, keys.secretKey]);
  const needs = needsOf(use, target);
  const open = ready ? openPoints(readyPoints(ready, needs, keys)) : 0;
  const technology = use.kind === 'page' ? pageOf(use, target) : isAddress(use, target) && target.session ? target.session : target.server;
  const session = use.kind === 'page' || isAddress(use, target) ? target.session : null;
  const title = t('sdk.take.of', { part: said(use.kind === 'call' && !isAddress(use, target) ? use.operation.label : use.part.name, locale), technology: t(`sdk.tech.${technology}`) });
  const told = toldOf(t, { integration, title, intro: t('sdk.take.readme', { version }), version, session });
  const name = `wizmoni-${use.kind === 'call' && !isAddress(use, target) ? use.operation.id.replace(/\W+/g, '-').toLowerCase() : use.part.id}-${technology}`;
  const showFile = (path: string) => {
    setFile(path);
    setTab('files');
  };
  const tabs: { value: Tab; label: ReactNode }[] = [
    { value: 'steps', label: t('sdk.take.steps') },
    { value: 'files', label: t('sdk.take.files', { count: integration.files.length }) },
    {
      value: 'connect',
      label: (
        <span className="row sdk-tab-name">
          {t('sdk.take.connect')}
          {open ? <span className="sdk-count is-open" title={t('sdk.take.open', { count: open })}>{open}</span> : null}
        </span>
      ),
    },
    { value: 'agent', label: t('sdk.take.agent') },
  ];
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      className="sdk-take"
      title={title}
      footer={
        <>
          <span className="small muted grow">{t('sdk.take.version', { version: versionName(sdk.choice, t) })}</span>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
          <ActionButton variant="primary" icon="download" action={async () => downloadBlob(`${name}.zip`, new Blob([await packedFiles(sdk, integration, told)], { type: 'application/zip' }))}>
            {t('sdk.take.zip')}
          </ActionButton>
        </>
      }
    >
      <div className="sdk-take-grid">
        <Technologies sdk={sdk} use={use} target={target} onTarget={onTarget} />
        <div className="sdk-take-main">
          <Segmented<Tab> value={tab} onChange={setTab} options={tabs} />
          {integration.notes?.map((note) => (
            <Notice key={note} tone={note === 'newest' ? 'info' : 'warn'}>
              {noteText(t, note, version)}
            </Notice>
          ))}
          {tab === 'connect' ? (
            <div className="stack">
              <BotPicker id="sdk-take-bot" bots={bots} value={botId} onPick={onBot} />
              {ready ? <ReadyList ready={ready} needs={needs} keys={keys} onKeys={setKeys} onChanged={refresh} /> : <p className="small muted" role="status">{t('sdk.ready.reading')}</p>}
            </div>
          ) : null}
          {tab === 'steps' ? (
            <>
              {open || !botId ? (
                <button type="button" className="sdk-take-hint" onClick={() => setTab('connect')}>
                  <Icon name={botId ? 'alert' : 'info'} size={15} />
                  <span className="grow">{botId ? t('sdk.take.open', { count: open }) : t('sdk.take.placeholders')}</span>
                  <Icon name="chevron" size={13} />
                </button>
              ) : null}
              <ol className="sdk-steps">
                {integration.steps.map((step) => {
                  const { title: name, body, files, code } = toldStep(t, step, { version, session });
                  return (
                    <li key={step.id}>
                      <h4>{name}</h4>
                      <p className="small muted">{body}</p>
                      {files?.length ? (
                        <span className="sdk-step-files">
                          {files.map((path) => (
                            <button key={path} type="button" className="sdk-path" onClick={() => showFile(path)}>
                              <Icon name="file" size={13} />
                              {path}
                            </button>
                          ))}
                        </span>
                      ) : null}
                      {code ? <CodeBlock code={code.code} lang={code.lang} name={code.name} /> : null}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : null}
          {tab === 'files' ? <Files sdk={sdk} integration={integration} open={file} onOpen={setFile} hasSecret={keys.secretKey !== null} /> : null}
          {tab === 'agent' ? <Agent sdk={sdk} use={use} target={target} title={title} name={name} connection={connection} /> : null}
        </div>
      </div>
    </Modal>
  );
}

function Files({ sdk, integration, open, onOpen, hasSecret }: { sdk: OpenedSdk; integration: Integration; open: string | null; onOpen: (path: string) => void; hasSecret: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const size = sdk.files[sdk.manifest.script]?.size;
  const rows = integration.files.map(({ path, code, about }): ShownFile => ({
    path,
    code,
    icon: FILE_ICON[about],
    note: t(`sdk.file.${about}`),
    ...(about === 'script' ? { instead: t('sdk.take.script', { version: sdk.choice.version, size: size ? format.bytes(size) : '—' }), read: async () => (await loadScripts(sdk)).chat } : {}),
    ...(about === 'env' && hasSecret ? { warning: t('sdk.take.secretInside') } : {}),
  }));
  return <FileViewer files={rows} open={open} onOpen={onOpen} />;
}

const AGENT_RULES = ['look', 'keep', 'secret', 'packages', 'check'] as const;

/** The same work as a request for a coding agent. A key that was just made never goes into it. */
function Agent({ sdk, use, target, title, name, connection }: { sdk: OpenedSdk; use: Use; target: Target; title: string; name: string; connection: ReturnType<typeof connectionOf> }) {
  const t = useTranslator();
  const { version } = sdk.choice;
  const text = useMemo(() => {
    const integration = integrationOf(sdk, use, target, connection, null);
    const told = toldOf(t, { integration, title, intro: t('sdk.take.readme', { version }), version, session: target.session });
    return promptOf({ task: t('sdk.agent.task', { title }), rules: AGENT_RULES.map((rule) => t(`sdk.agent.${rule}`)), told, files: integration.files, fileTitle: t('sdk.agent.files') });
  }, [sdk, use, target, connection, title, version, t]);
  return (
    <div className="stack">
      <p className="small muted">{t('sdk.agent.hint')}</p>
      <CodeBlock code={text} lang="markdown" name={`${name}.md`} tall />
      <span>
        <DownloadMenu label={t('sdk.agent.download')} choices={[{ key: 'md', label: `${name}.md`, get: () => downloadText(`${name}.md`, text, 'text/markdown;charset=utf-8') }]} />
      </span>
    </div>
  );
}

const PAGE_GROUPS: { id: 'any' | 'framework' | 'elsewhere'; items: readonly PageTechnology[] }[] = [
  { id: 'any', items: ['html', 'javascript', 'typescript'] },
  { id: 'framework', items: ['react', 'next', 'vue', 'nuxt', 'svelte', 'angular', 'astro'] },
  { id: 'elsewhere', items: ['wordpress', 'mobile', 'gtm'] },
];
const ADDRESS_SERVERS = SESSION_SERVERS.filter((server) => server !== 'wordpress');
const TYPED_SESSIONS: readonly SessionServer[] = ['next', 'nuxt', 'sveltekit', 'astro', 'express', 'hono'];

interface TechChoice {
  technology: PageTechnology | ServerTechnology | SessionServer;
  isOn: boolean;
  pick: () => void;
}

interface TechGroup {
  id: 'any' | 'framework' | 'elsewhere' | 'address' | 'call';
  items: TechChoice[];
}

/** The technologies as a list beside the steps, and as a menu above them where there is no room for a list. */
function TechPicker({ groups }: { groups: readonly TechGroup[] }) {
  const t = useTranslator();
  const all = groups.flatMap(({ id, items }) => items.map((item) => ({ ...item, value: `${id} ${item.technology}` })));
  return (
    <>
      <div className="field sdk-tech-menu">
        <label htmlFor="sdk-take-technology">{t('sdk.techs.label')}</label>
        <SelectBox id="sdk-take-technology" className="select" value={all.find((item) => item.isOn)?.value ?? ''} aria-label={t('sdk.techs.label')} onChange={(event) => all.find((item) => item.value === event.target.value)?.pick()}>
          {groups.map(({ id, items }) => (
            <optgroup key={id} label={t(`sdk.techs.${id}`)}>
              {items.map(({ technology }) => (
                <option key={technology} value={`${id} ${technology}`}>
                  {t(`sdk.tech.${technology}`)}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectBox>
      </div>
      {groups.map(({ id, items }) => (
        <div key={id} role="radiogroup" aria-label={t(`sdk.techs.${id}`)}>
          <span className="xs muted">{t(`sdk.techs.${id}`)}</span>
          {items.map(({ technology, isOn, pick }) => (
            <button key={technology} type="button" role="radio" aria-checked={isOn} className={cn('sdk-tech', isOn && 'is-on')} onClick={pick}>
              <TechMark technology={technology} />
              <span className="trunc">{t(`sdk.tech.${technology}`)}</span>
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

function Technologies({ sdk, use, target, onTarget }: { sdk: OpenedSdk; use: Use; target: Target; onTarget: (target: Target) => void }) {
  const t = useTranslator();
  const set = (change: Partial<Target>) => onTarget({ ...target, ...change });
  const isPublished = isOnNpm(sdk);
  const asAddress = isAddress(use, target);
  const page = use.kind === 'page' ? pageOf(use, target) : null;
  const withPackage = page ? !WITHOUT_BUNDLER.includes(page) : asAddress ? TYPED_SESSIONS.includes(target.session as SessionServer) : target.server === 'node';
  const knowsBoth = page ? BOTH_KINDS.includes(page) : withPackage;
  const known = PAGE_TECHNOLOGIES.filter((item) => use.part.kind !== 'headless' || OWN_DESIGNS.includes(item));
  const pickPage = (next: PageTechnology) => {
    const stays = target.session !== 'wordpress' && target.session !== USUAL_SESSION[target.page];
    set({ page: next, session: target.session === null || (stays && target.session !== null) ? target.session : (USUAL_SESSION[next] ?? 'express') });
  };
  const groups: TechGroup[] = page
    ? PAGE_GROUPS.map(({ id, items }) => ({ id, items: items.filter((item) => known.includes(item)).map((item) => ({ technology: item, isOn: item === page, pick: () => pickPage(item) })) })).filter(({ items }) => items.length > 0)
    : [
        ...(canBeAddress(use) ? [{ id: 'address' as const, items: ADDRESS_SERVERS.map((item) => ({ technology: item, isOn: asAddress && item === target.session, pick: () => set({ session: item }) })) }] : []),
        { id: 'call', items: SERVER_TECHNOLOGIES.map((item) => ({ technology: item, isOn: !asAddress && item === target.server, pick: () => set({ server: item, ...(canBeAddress(use) ? { session: null } : {}) }) })) },
      ];
  return (
    <div className="sdk-techs">
      <TechPicker groups={groups} />
      <div className="sdk-tech-options">
        {knowsBoth ? (
          <Segmented value={target.typed ? 'ts' : 'js'} onChange={(value) => set({ typed: value === 'ts' })} options={[{ value: 'ts', label: 'TypeScript' }, { value: 'js', label: 'JavaScript' }]} />
        ) : null}
        {withPackage ? (
          <div className="field">
            <label htmlFor="sdk-take-manager">{t('sdk.take.manager')}</label>
            <SelectBox id="sdk-take-manager" className="select select-sm" value={target.manager} aria-label={t('sdk.take.manager')} onChange={(event) => set({ manager: event.target.value as PackageManager })}>
              {PACKAGE_MANAGERS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        {page && !withPackage && isPublished ? (
          <div className="field">
            <label htmlFor="sdk-take-source">{t('sdk.take.source')}</label>
            <SelectBox id="sdk-take-source" className="select select-sm" value={target.source} aria-label={t('sdk.take.source')} onChange={(event) => set({ source: event.target.value as Target['source'] })}>
              {SCRIPT_SOURCES.map((item) => (
                <option key={item} value={item}>
                  {t(`sdk.source.${item}`)}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        {isPublished && (withPackage || (page && target.source === 'cdn')) ? (
          <label className="check small">
            <input type="checkbox" checked={target.pinned} onChange={(event) => set({ pinned: event.target.checked })} />
            {t('sdk.take.pinned', { version: sdk.choice.version })}
          </label>
        ) : null}
        {page ? (
          <div className="field">
            <label htmlFor="sdk-take-session">{t('sdk.take.session')}</label>
            <SelectBox id="sdk-take-session" className="select select-sm" value={target.session ?? ''} aria-label={t('sdk.take.session')} onChange={(event) => set({ session: (event.target.value || null) as Target['session'] })}>
              <option value="">{t('sdk.take.noSession')}</option>
              {SESSION_SERVERS.filter((item) => item !== 'wordpress' || page === 'wordpress').map((item) => (
                <option key={item} value={item}>
                  {t(`sdk.tech.${item}`)}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('sdk.take.sessionHint')}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
