'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useTransition } from 'react';
import useSWR from 'swr';
import { CLICKHOUSE_DOWNLOAD_MB, STORE_CONTAINER, STORE_VOLUME } from '@/core/bots/stores/built-in';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { FormResult } from '@/features/settings/actions';
import type { StoreInstallView } from '../storage-actions';
import { installStoreAction, storeInstallAction } from '../storage-actions';

const COMMANDS = [
  { system: 'Linux, macOS', command: 'sh install.sh --conversations clickhouse' },
  { system: 'Windows', command: 'powershell -ExecutionPolicy Bypass -File install.ps1 -Conversations clickhouse' },
] as const;

function useInstall(onEnd: (view: StoreInstallView) => void) {
  const { data, mutate } = useSWR('bot-store-install', () => storeInstallAction(), { revalidateOnFocus: false, refreshInterval: (view) => (view?.state && !view.state.error ? 2_000 : 0) });
  const running = Boolean(data?.state && !data.state.error);
  const before = useRef(false);
  useEffect(() => {
    if (before.current && !running && data) onEnd(data);
    before.current = running;
  }, [running, data, onEnd]);
  return { view: data ?? null, running, begin: async () => void (await mutate(await installStoreAction(), { revalidate: false })) };
}

export function BuiltInStore({ onReady }: { onReady: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const { view, running, begin } = useInstall((ended) => {
    if (ended.state) return;
    onReady();
    router.refresh();
  });
  if (!view) return null;
  const { docker, state } = view;
  return (
    <div className="bot-store">
      <div className="stack-xs" style={{ minWidth: 0 }}>
        <span className="row wrap">
          <TechLogo tech="clickhouse" size={16} />
          <strong>{t('bots.stores.install.title')}</strong>
        </span>
        <span className="small muted">{t('bots.stores.install.about')}</span>
        {running && state ? (
          <span className="small" role="status">
            {t(`bots.stores.install.step.${state.step}`)}
            {state.share === null ? null : ` · ${format.percent(state.share, 0)}`}
          </span>
        ) : null}
        {state?.error ? <Notice tone="crit">{saidText(t, state.error)}</Notice> : null}
        {docker ? null : (
          <>
            <span className="small">{t('bots.stores.install.byHand')}</span>
            {COMMANDS.map(({ system, command }) => (
              <span key={system} className="row wrap">
                <span className="xs muted">{system}</span>
                <code className="mono xs break">{command}</code>
                <CopyButton text={command} />
              </span>
            ))}
          </>
        )}
      </div>
      {docker ? (
        <ConfirmButton small icon={running ? 'refresh' : 'download'} disabled={running} label={t(running ? 'bots.stores.install.running' : state?.error ? 'bots.stores.install.again' : 'bots.stores.install.do')} title={t('bots.stores.install.confirm')} body={t('bots.stores.install.confirmBody', { size: CLICKHOUSE_DOWNLOAD_MB, container: STORE_CONTAINER, volume: STORE_VOLUME })} confirmLabel={t('bots.stores.install.do')} onConfirm={begin} />
      ) : null}
    </div>
  );
}

export function RestartStore({ onResult }: { onResult: (result: FormResult) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  const { running, begin } = useInstall((ended) => {
    onResult(ended.state?.error ? { error: ended.state.error } : { ok: 'bots.stores.install.done' });
    router.refresh();
  });
  return (
    <button type="button" className="btn btn-sm" disabled={pending || running} onClick={() => start(begin)}>
      <Icon name="refresh" size={14} className={pending || running ? 'spin' : undefined} />
      {t('bots.stores.install.again')}
    </button>
  );
}
