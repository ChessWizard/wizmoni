'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import { parseRange } from '@/core/net/cidr';
import type { Severity } from '@/core/rules/types';
import type { AttackLimits } from '@/core/security/attacks';
import { ATTACK_GROUP, ATTACK_GROUPS, ATTACK_TYPES, DEFAULT_LIMITS } from '@/core/security/attacks';
import type { BlockMethod, BlockingSettings } from '@/core/security/blocks';
import { BLOCK_METHODS, blockingReady } from '@/core/security/blocks';
import type { SecuritySettings, WatchSettings } from '@/core/security/settings';
import { KEEP_DAYS } from '@/core/security/settings';
import { useTranslator } from '@/shared/i18n/provider';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { WatchedResource } from '@/services/security/attacks';
import { saveSecuritySettingsAction } from '../actions';
import type { ScanActionResult } from '../scan-actions';
import { saveBlockingAction, saveKeepAction, saveWatchAction } from '../scan-actions';
import { Outcome } from './scan-bits';
import type { ChannelOption } from './scan-dialog';
import { ChannelChoice, toggled } from './scan-dialog';

const EVERY = [1, 2, 5, 10, 15, 30, 60];
const LIMIT_KEYS = Object.keys(DEFAULT_LIMITS) as (keyof AttackLimits)[];

function SaveRow({ pending, disabled, result, onSave }: { pending: boolean; disabled?: boolean; result: ScanActionResult | null; onSave: () => void }) {
  const t = useTranslator();
  return (
    <div className="row wrap" style={{ gap: 10 }}>
      <button type="button" className="btn btn-primary btn-sm" disabled={pending || disabled} onClick={onSave}>
        <Icon name={pending ? 'refresh' : 'check'} size={14} className={pending ? 'spin' : undefined} />
        {t('common.save')}
      </button>
      <Outcome result={result} />
    </div>
  );
}

function useSaving() {
  const router = useRouter();
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  const save = (work: () => Promise<ScanActionResult>) =>
    start(async () => {
      setResult(await work());
      router.refresh();
    });
  return { result, pending, save };
}

function WatchForm({ projectId, watch, resources, channels }: { projectId: string; watch: WatchSettings; resources: WatchedResource[]; channels: ChannelOption[] }) {
  const t = useTranslator();
  const id = useId();
  const [value, setValue] = useState(watch);
  const [allow, setAllow] = useState(watch.allow.join('\n'));
  const [limits, setLimits] = useState<Record<string, string>>(Object.fromEntries(LIMIT_KEYS.map((key) => [key, String(watch.limits[key])])));
  const { result, pending, save } = useSaving();
  const addresses = [...new Set(allow.split(/[\s,;]+/).filter(Boolean))];
  const wrong = addresses.filter((address) => parseRange(address) === null);
  return (
    <Panel title={t('security.settings.watch')} icon="target" bodyClassName="form">
      <label className="check">
        <input type="checkbox" checked={value.enabled} onChange={(event) => setValue({ ...value, enabled: event.target.checked })} />
        <span>{t('security.settings.watchOn')}</span>
      </label>
      <p className="small muted">{t('security.settings.watchHint')}</p>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-every`}>{t('security.settings.every')}</label>
          <SelectBox id={`${id}-every`} className="select" value={String(value.everyMin)} disabled={!value.enabled} onChange={(event) => setValue({ ...value, everyMin: Number(event.target.value) })}>
            {[...new Set([...EVERY, value.everyMin])]
              .sort((a, b) => a - b)
              .map((minutes) => (
                <option key={minutes} value={String(minutes)}>
                  {t('security.settings.minutes', { count: minutes })}
                </option>
              ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor={`${id}-severity`}>{t('security.settings.tell')}</label>
          <SelectBox id={`${id}-severity`} className="select" value={value.minSeverity} disabled={!value.enabled} onChange={(event) => setValue({ ...value, minSeverity: event.target.value as Severity })}>
            {(['CRIT', 'WARN'] as const).map((severity) => (
              <option key={severity} value={severity}>
                {severity === 'CRIT' ? t('security.scan.onlyCritical') : t('security.scan.andAbove', { severity: t(`severity.${severity}`) })}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('security.settings.tellHint')}</span>
        </div>
      </div>
      <div className="field">
        <span className="label">{t('security.scan.channels')}</span>
        <ChannelChoice channels={channels} selected={value.channelIds} onChange={(channelIds) => setValue({ ...value, channelIds })} idPrefix={`${id}-ch`} />
        <span className="hint">{t('security.scan.channelsHint')}</span>
      </div>
      <fieldset className="sec-block">
        <legend>{t('security.settings.types')}</legend>
        <div className="sec-types">
          {ATTACK_GROUPS.map((group) => (
            <div key={group} className="stack" style={{ gap: 6 }}>
              <b className="small">{t(`attack.group.${group}`)}</b>
              {ATTACK_TYPES.filter((type) => ATTACK_GROUP[type] === group).map((type) => (
                <div key={type} className="row" style={{ gap: 4 }}>
                  <label className="check">
                    <input type="checkbox" checked={!value.off.includes(type)} disabled={!value.enabled} onChange={() => setValue({ ...value, off: toggled(value.off, type) })} />
                    <span className="small">{t(`attack.type.${type}`)}</span>
                  </label>
                  <HelpTip icon="help" label={t(`attack.type.${type}`)}>
                    {t(`attack.typeHint.${type}`)}
                  </HelpTip>
                </div>
              ))}
            </div>
          ))}
        </div>
      </fieldset>
      <fieldset className="sec-block">
        <legend>{t('security.settings.limits')}</legend>
        <span className="hint">{t('security.settings.limitsHint')}</span>
        <div className="form-grid">
          {LIMIT_KEYS.map((key) => (
            <div key={key} className="field">
              <label htmlFor={`${id}-${key}`}>{t(`security.settings.limit.${key}`)}</label>
              <input id={`${id}-${key}`} className="input" type="number" min={1} value={limits[key]} disabled={!value.enabled} onChange={(event) => setLimits({ ...limits, [key]: event.target.value })} />
              <span className="hint">{t(`security.settings.limitHint.${key}`)}</span>
            </div>
          ))}
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor={`${id}-allow`}>{t('security.settings.allow')}</label>
        <textarea id={`${id}-allow`} className="input mono" rows={4} value={allow} onChange={(event) => setAllow(event.target.value)} placeholder={'203.0.113.0/24\n2001:db8::/32'} />
        <span className="hint">{t('security.settings.allowHint')}</span>
        {wrong.length ? <span className="error-text small">{t('security.settings.allowWrong', { list: wrong.slice(0, 5).join(', ') })}</span> : null}
      </div>
      <fieldset className="sec-block">
        <legend>{t('security.settings.resources')}</legend>
        {resources.length ? (
          <div className="check-list sec-scroll">
            {resources.map((resource) => (
              <label key={resource.id} className="check">
                <input type="checkbox" checked={!value.leftOut.includes(resource.id)} disabled={!value.enabled} onChange={() => setValue({ ...value, leftOut: toggled(value.leftOut, resource.id) })} />
                <ResourceMark kind={resource.kind} memberKind={resource.memberKind} size={14} />
                <span className="trunc">{resource.name}</span>
              </label>
            ))}
          </div>
        ) : (
          <p className="small muted">{t('security.watched.noneBody')}</p>
        )}
      </fieldset>
      <SaveRow pending={pending} disabled={wrong.length > 0} result={result} onSave={() => save(() => saveWatchAction(projectId, { ...value, allow: addresses, limits: Object.fromEntries(LIMIT_KEYS.map((key) => [key, Math.round(Number(limits[key]))])) }))} />
    </Panel>
  );
}

function BlockingForm({ projectId, blocking, accounts }: { projectId: string; blocking: BlockingSettings; accounts: { account: string; credentialId: string | null }[] }) {
  const t = useTranslator();
  const id = useId();
  const [value, setValue] = useState(blocking);
  const [hours, setHours] = useState(String(blocking.hours));
  const [perHour, setPerHour] = useState(String(blocking.perHour));
  const { result, pending, save } = useSaving();
  const cloud = value.method !== 'manual';
  const next: BlockingSettings = { ...value, hours: Math.round(Number(hours)), perHour: Math.round(Number(perHour)) };
  return (
    <Panel title={t('security.settings.blocking')} icon="shield" bodyClassName="form">
      <p className="small muted">{t('security.settings.blockingHint')}</p>
      <div className="sec-choices">
        {BLOCK_METHODS.map((method: BlockMethod) => (
          <button key={method} type="button" className={`sec-choice${value.method === method ? ' is-on' : ''}`} aria-pressed={value.method === method} onClick={() => setValue({ ...value, method })}>
            <b>{t(`security.block.method.${method}`)}</b>
            <span className="xs muted">{t(`security.block.methodHint.${method}`)}</span>
          </button>
        ))}
      </div>
      {cloud ? (
        <>
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`${id}-account`}>{t('security.settings.account')}</label>
              {accounts.length ? (
                <SelectBox
                  id={`${id}-account`}
                  className="select"
                  value={value.account}
                  onChange={(event) => {
                    const chosen = accounts.find((item) => item.account === event.target.value);
                    setValue({ ...value, account: event.target.value, credentialId: chosen?.credentialId ?? null });
                  }}
                >
                  <option value="">{t('security.settings.accountChoose')}</option>
                  {[...accounts.map((item) => item.account), ...(value.account && !accounts.some((item) => item.account === value.account) ? [value.account] : [])].map((account) => (
                    <option key={account} value={account}>
                      {account}
                    </option>
                  ))}
                </SelectBox>
              ) : (
                <input id={`${id}-account`} className="input mono" value={value.account} onChange={(event) => setValue({ ...value, account: event.target.value })} />
              )}
            </div>
            {value.method === 'gcp_firewall' ? (
              <div className="field">
                <label htmlFor={`${id}-network`}>{t('security.settings.network')}</label>
                <input id={`${id}-network`} className="input mono" value={value.network} onChange={(event) => setValue({ ...value, network: event.target.value.trim() })} />
                <span className="hint">{t('security.settings.networkHint')}</span>
              </div>
            ) : (
              <div className="field">
                <label htmlFor={`${id}-policy`}>{t('security.settings.policy')}</label>
                <input id={`${id}-policy`} className="input mono" value={value.policy} onChange={(event) => setValue({ ...value, policy: event.target.value.trim() })} />
                <span className="hint">{t('security.settings.policyHint')}</span>
              </div>
            )}
          </div>
          <Notice tone="warn">
            <span className="small">{t(value.method === 'gcp_firewall' ? 'security.settings.firewallRights' : 'security.settings.armorRights')}</span>
          </Notice>
        </>
      ) : null}
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-hours`}>{t('security.settings.hours')}</label>
          <input id={`${id}-hours`} className="input" type="number" min={0} value={hours} onChange={(event) => setHours(event.target.value)} />
          <span className="hint">{t('security.settings.hoursHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${id}-per`}>{t('security.settings.perHour')}</label>
          <input id={`${id}-per`} className="input" type="number" min={1} value={perHour} onChange={(event) => setPerHour(event.target.value)} />
          <span className="hint">{t('security.settings.perHourHint')}</span>
        </div>
      </div>
      <SaveRow pending={pending} disabled={!blockingReady(next)} result={result} onSave={() => save(() => saveBlockingAction(projectId, next))} />
    </Panel>
  );
}

const LIMITS = ['keyRotationDays', 'secretRotationDays', 'warnDays', 'critDays'] as const;

function ExpiryForm({ projectId, settings }: { projectId: string; settings: SecuritySettings }) {
  const t = useTranslator();
  const id = useId();
  const [values, setValues] = useState(Object.fromEntries(LIMITS.map((name) => [name, String(settings[name])])) as Record<(typeof LIMITS)[number], string>);
  const [exposureScan, setExposureScan] = useState(settings.exposureScan);
  const { result, pending, save } = useSaving();
  return (
    <Panel title={t('security.settings.title')} icon="key" bodyClassName="form">
      <div className="form-grid">
        {LIMITS.map((name) => (
          <div className="field" key={name}>
            <label htmlFor={`${id}-${name}`}>{t(`security.settings.${name}`)}</label>
            <input id={`${id}-${name}`} className="input" inputMode="numeric" value={values[name]} onChange={(event) => setValues({ ...values, [name]: event.target.value })} />
            <span className="hint">{t(`security.settings.${name}Hint`)}</span>
          </div>
        ))}
      </div>
      <label className="check">
        <input type="checkbox" checked={exposureScan} onChange={(event) => setExposureScan(event.target.checked)} />
        <span>{t('security.settings.exposureScan')}</span>
      </label>
      <span className="hint">{t('security.settings.exposureScanHint')}</span>
      <SaveRow pending={pending} result={result} onSave={() => save(async () => saveSecuritySettingsAction(projectId, { ...values, exposureScan }))} />
    </Panel>
  );
}

function KeepForm({ projectId, days }: { projectId: string; days: number }) {
  const t = useTranslator();
  const id = useId();
  const [value, setValue] = useState(String(days));
  const { result, pending, save } = useSaving();
  return (
    <Panel title={t('security.settings.keep')} icon="database" bodyClassName="form">
      <div className="field sec-narrow">
        <label htmlFor={id}>{t('security.settings.keepFor')}</label>
        <SelectBox id={id} className="select" value={value} onChange={(event) => setValue(event.target.value)}>
          {[...new Set<number>([...KEEP_DAYS, days])]
            .sort((a, b) => a - b)
            .map((item) => (
              <option key={item} value={String(item)}>
                {t('security.accept.days', { days: item })}
              </option>
            ))}
        </SelectBox>
        <span className="hint">{t('security.settings.keepHint')}</span>
      </div>
      <SaveRow pending={pending} result={result} onSave={() => save(() => saveKeepAction(projectId, Number(value)))} />
    </Panel>
  );
}

export function SecuritySettingsView({ projectId, settings, resources, channels, accounts }: { projectId: string; settings: SecuritySettings; resources: WatchedResource[]; channels: ChannelOption[]; accounts: { account: string; credentialId: string | null }[] }) {
  return (
    <div className="stack-lg">
      <WatchForm projectId={projectId} watch={settings.watch} resources={resources} channels={channels} />
      <BlockingForm projectId={projectId} blocking={settings.blocking} accounts={accounts} />
      <ExpiryForm projectId={projectId} settings={settings} />
      <KeepForm projectId={projectId} days={settings.keepDays} />
    </div>
  );
}
