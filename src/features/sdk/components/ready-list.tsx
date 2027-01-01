'use client';

import type { ReactNode } from 'react';
import { useState, useTransition } from 'react';
import type { ApiScope } from '@/core/api/keys';
import { SCOPE_SETS } from '@/core/api/keys';
import { normalizeOrigin } from '@/core/api/origins';
import { describeError } from '@/core/format/errors';
import type { KeysInHand, Needs, Readiness, ReadyPoint, ReadyState } from '@/core/sdk/ready';
import { fittingKeys, readyPoints } from '@/core/sdk/ready';
import type { SdkSubject, SubjectReadiness } from '@/core/sdk/setup';
import { useAllowed } from '@/features/access/components/access-provider';
import { saveWebChannelAction } from '@/features/bots/actions';
import { createApiKeyAction, updateApiKeyAction } from '@/features/settings/api-actions';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';

const STATE_ICON: Record<ReadyState, IconName> = { ok: 'check', todo: 'alert', wait: 'clock', note: 'info' };

function Row({ state, title, children }: { state: ReadyState; title: ReactNode; children?: ReactNode }) {
  return (
    <li className={cn('sdk-ready', `is-${state}`)}>
      <Icon name={STATE_ICON[state]} size={15} />
      <div className="stack-xs grow">
        <span className="small">{title}</span>
        {children}
      </div>
    </li>
  );
}

interface ListProps {
  ready: Readiness;
  needs: Needs;
  keys: KeysInHand;
  onKeys: (keys: KeysInHand) => void;
  onChanged: () => void;
}

/** What is there for the real thing and what is missing, each with the click that takes care of it. */
export function ReadyList({ ready, needs, keys, onKeys, onChanged }: ListProps) {
  const t = useTranslator();
  const format = useFormat();
  const allowed = useAllowed();
  const { api, bot, subject } = ready;
  const mayKeys = allowed('bots.api');

  const rowOf = ({ id, state }: ReadyPoint): ReactNode => {
    switch (id) {
      case 'server':
        return (
          <Row key={id} state={state} title={state === 'ok' ? t('sdk.ready.server', { count: api.servers }) : t('sdk.ready.noServer')}>
            {state === 'ok' ? null : <span className="hint">{t('sdk.ready.noServerHint')}</span>}
          </Row>
        );
      case 'address':
        return (
          <Row key={id} state={state} title={api.apiUrl ? t('sdk.ready.address', { address: api.apiUrl }) : t('sdk.ready.noAddress')}>
            {api.apiUrl ? null : <span className="hint">{t('sdk.ready.noAddressHint')}</span>}
          </Row>
        );
      case 'bot':
        return bot ? (
          <Row key={id} state={state} title={t(bot.isOn ? 'sdk.ready.bot' : 'sdk.ready.botOff', { name: bot.name })}>
            {bot.isOn ? null : (
              <span>
                <ButtonLink href={`/bots/${bot.id}`} small icon="external">
                  {t('sdk.ready.openBot')}
                </ButtonLink>
              </span>
            )}
          </Row>
        ) : (
          <Row key={id} state={state} title={t('sdk.ready.noBot')} />
        );
      case 'web':
        return (
          <Row key={id} state={state} title={t(state === 'ok' ? 'sdk.ready.web' : 'sdk.ready.webOff')}>
            {state === 'ok' || !bot ? null : allowed('bots.channels') ? (
              <span>
                <ActionButton
                  small
                  icon="play"
                  action={async () => {
                    const saved = await saveWebChannelAction(bot.id, bot.channelId, { enabled: true, settings: bot.web });
                    if (saved && 'error' in saved) throw new Error(saidText(t, saved.error));
                    onChanged();
                  }}
                >
                  {t('sdk.ready.turnOn')}
                </ActionButton>
              </span>
            ) : (
              <span className="hint">{t('sdk.ready.askChannel')}</span>
            )}
          </Row>
        );
      case 'pageKey':
        return bot ? <PageKeyRow key={id} bot={bot} subject={subject} mayKeys={mayKeys} keys={keys} onKeys={onKeys} onChanged={onChanged} /> : null;
      case 'secretKey':
        return bot ? <SecretKeyRow key={id} bot={bot} subject={subject} scopes={needs.scopes ?? []} mayKeys={mayKeys} keys={keys} onKeys={onKeys} onChanged={onChanged} /> : null;
      case 'visit': {
        const { origin, last } = subject?.visits ?? {};
        return <Row key={id} state={state} title={!last ? t('sdk.ready.noVisit') : origin ? t('sdk.ready.visit', { site: origin, time: format.ago(last) }) : t('sdk.ready.visitSomewhere', { time: format.ago(last) })} />;
      }
    }
  };

  return <ul className="sdk-ready-list">{readyPoints(ready, needs, keys).map(rowOf)}</ul>;
}

interface KeyRow {
  bot: SdkSubject;
  subject: SubjectReadiness | null;
  mayKeys: boolean;
  keys: KeysInHand;
  onKeys: (keys: KeysInHand) => void;
  onChanged: () => void;
}

function PageKeyRow({ bot, subject, mayKeys, keys, onKeys, onChanged }: KeyRow) {
  const t = useTranslator();
  const [site, setSite] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const rows = subject?.pageKeys ?? [];
  const chosen = rows.find((row) => row.id === keys.pageKeyId) ?? rows[0] ?? null;
  const origin = normalizeOrigin(/^https?:\/\//i.test(site.trim()) || !site.trim() ? site : `https://${site.trim()}`);
  const isKnown = Boolean(origin && chosen?.origins.includes(origin));

  const allow = () =>
    start(async () => {
      setError(null);
      if (!origin) return setError('api.error.origin');
      try {
        const answer = chosen ? await updateApiKeyAction(chosen.id, { name: chosen.name, botIds: [bot.id], origins: [...chosen.origins, origin] }) : await createApiKeyAction({ kind: 'publishable', name: t('sdk.key.pageName', { bot: bot.name }).slice(0, 80), botIds: [bot.id], origins: [origin] });
        if (answer && 'error' in answer) return setError(answer.error);
        setSite('');
        onChanged();
      } catch (failed) {
        setError(describeError(failed));
      }
    });

  return (
    <Row state={chosen ? 'ok' : 'todo'} title={t(chosen ? 'sdk.ready.pageKey' : 'sdk.ready.noPageKey')}>
      {rows.length > 1 ? (
        <SelectBox className="select select-sm" value={chosen?.id ?? ''} aria-label={t('sdk.ready.pageKey')} onChange={(event) => onKeys({ ...keys, pageKeyId: event.target.value })}>
          {rows.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </SelectBox>
      ) : null}
      {chosen ? <span className="xs muted break">{t('sdk.ready.sites', { list: chosen.origins.join(', ') })}</span> : null}
      {mayKeys ? (
        <form
          className="sdk-site"
          onSubmit={(event) => {
            event.preventDefault();
            allow();
          }}
        >
          <input className="input" value={site} placeholder="https://www.example.com" inputMode="url" aria-label={t('sdk.key.site')} onChange={(event) => setSite(event.target.value)} />
          <button type="submit" className="btn btn-sm" disabled={pending || !site.trim() || isKnown}>
            <Icon name={pending ? 'refresh' : isKnown ? 'check' : 'plus'} size={13} className={pending ? 'spin' : undefined} />
            {t(isKnown ? 'sdk.key.known' : chosen ? 'sdk.key.allow' : 'sdk.key.make')}
          </button>
        </form>
      ) : chosen ? null : (
        <span className="hint">{t('sdk.ready.askKey')}</span>
      )}
      {error ? <span className="error-text xs">{saidText(t, error)}</span> : null}
    </Row>
  );
}

function SecretKeyRow({ bot, subject, scopes, mayKeys, keys, onKeys, onChanged }: KeyRow & { scopes: readonly string[] }) {
  const t = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const wanted = [...new Set<string>([...SCOPE_SETS.chat.slice(0, 1), ...scopes])] as ApiScope[];
  const fitting = fittingKeys(subject, scopes);
  const make = () =>
    start(async () => {
      setError(null);
      try {
        const answer = await createApiKeyAction({ kind: 'secret', name: t('sdk.key.serverName', { bot: bot.name }).slice(0, 80), botIds: [bot.id], scopes: wanted });
        if ('error' in answer) return setError(answer.error);
        onKeys({ ...keys, secretKey: answer.key });
        onChanged();
      } catch (failed) {
        setError(describeError(failed));
      }
    });
  if (keys.secretKey)
    return (
      <Row state="ok" title={t('sdk.ready.secretMade')}>
        <span className="hint">{t('sdk.ready.secretMadeHint')}</span>
      </Row>
    );
  return (
    <Row state={fitting.length ? 'ok' : 'todo'} title={fitting.length ? t('sdk.ready.secretKey', { list: fitting.map((row) => `${row.name} (${row.hint})`).join(', ') }) : t('sdk.ready.noSecretKey')}>
      {fitting.length ? <span className="hint">{t('sdk.ready.secretKeyHint')}</span> : null}
      {mayKeys ? (
        <span>
          <button type="button" className="btn btn-sm" disabled={pending} onClick={make}>
            <Icon name={pending ? 'refresh' : 'key'} size={13} className={pending ? 'spin' : undefined} />
            {t('sdk.key.makeSecret')}
          </button>
        </span>
      ) : fitting.length ? null : (
        <span className="hint">{t('sdk.ready.askKey')}</span>
      )}
      {error ? <span className="error-text xs">{saidText(t, error)}</span> : null}
    </Row>
  );
}
