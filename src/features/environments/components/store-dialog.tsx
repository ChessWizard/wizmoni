'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { StoreKind } from '@/core/environments/model';
import { STORE_KINDS } from '@/core/environments/model';
import type { EnvironmentsData, StoreView } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';
import { TechLogo } from '@/shared/ui/tech-logos';
import { saveStoreAction } from '../actions';
import type { Flash } from './env-bits';
import { ErrorLine } from './env-bits';

export function StoreDialog({ data, store, onClose, onDone }: { data: EnvironmentsData; store: StoreView | null; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const text = (key: string, fallback = '') => (typeof store?.config[key] === 'string' ? (store.config[key] as string) : fallback);
  const [kind, setKind] = useState<StoreKind>(store?.kind ?? (data.choices.credentials.length ? 'gcp' : 'vault'));
  const [name, setName] = useState(store?.name ?? '');
  const [credentialId, setCredentialId] = useState(store?.credentialId ?? data.choices.credentials[0]?.id ?? '');
  const [project, setProject] = useState(text('project') || (data.choices.credentials[0]?.project ?? ''));
  const [prefix, setPrefix] = useState(store ? text('prefix') : `${data.project.slug}-`);
  const [locations, setLocations] = useState(Array.isArray(store?.config.locations) ? (store.config.locations as string[]).join(', ') : '');
  const [address, setAddress] = useState(text('address'));
  const [mount, setMount] = useState(text('mount', 'secret'));
  const [path, setPath] = useState(text('path', data.project.slug));
  const [namespace, setNamespace] = useState(text('namespace'));
  const [auth, setAuth] = useState(text('auth', 'approle'));
  const [roleId, setRoleId] = useState(text('roleId'));
  const [ca, setCa] = useState(text('ca'));
  const [secret, setSecret] = useState('');
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [pending, start] = useTransition();
  const locked = Boolean(store?.values);
  const save = () =>
    start(async () => {
      setFailure(null);
      const config = kind === 'gcp' ? { project, prefix, locations: locations.split(/[\s,]+/).filter(Boolean) } : { address: address.trim().replace(/\/+$/, ''), mount, path, namespace, auth, roleId, ca };
      const outcome = await saveStoreAction(data.project.id, store?.id ?? null, { kind, name: name.trim() || t(`env.store.kind.${kind}`), credentialId: kind === 'gcp' ? credentialId : null, config, secret: kind === 'vault' && secret ? secret : null });
      if (outcome && 'error' in outcome && outcome.error) setFailure({ error: outcome.error, detail: (outcome as { detail?: string }).detail });
      else onDone({ tone: 'ok', text: t('env.store.saved') });
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={store ? t('env.store.edit', { name: store.name }) : t('env.store.new')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || (kind === 'gcp' && !credentialId)} onClick={save}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
            {t('env.store.saveCheck')}
          </button>
        </>
      }
    >
      <div className="stack">
        {!store ? (
          <div className="env-options">
            {STORE_KINDS.map((item) => (
              <label key={item} className={cn('env-option', kind === item && 'is-on')}>
                <input type="radio" className="sr-only" name="store-kind" checked={kind === item} onChange={() => setKind(item)} />
                <strong className="row">
                  {item === 'gcp' ? <TechLogo tech="gcp" size={16} /> : <Icon name="lock" size={16} />}
                  {t(`env.store.kind.${item}`)}
                </strong>
                <span className="xs muted">{t(`env.store.kind.${item}Hint`)}</span>
              </label>
            ))}
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="store-name">{t('env.store.name')}</label>
          <input id="store-name" className="input" value={name} maxLength={80} placeholder={t(`env.store.kind.${kind}`)} onChange={(event) => setName(event.target.value)} />
        </div>
        {kind === 'gcp' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="store-credential">{t('env.store.credential')}</label>
                {data.choices.credentials.length ? (
                  <SelectBox
                    id="store-credential"
                    className="select"
                    value={credentialId}
                    onChange={(event) => {
                      setCredentialId(event.target.value);
                      const next = data.choices.credentials.find((item) => item.id === event.target.value)?.project;
                      if (next && !locked) setProject(next);
                    }}
                  >
                    {data.choices.credentials.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </SelectBox>
                ) : (
                  <span className="small muted">
                    {t('env.store.noCredential')} <Link href={`/p/${data.project.slug}/settings`}>{t('env.store.openSettings')}</Link>
                  </span>
                )}
              </div>
              <div className="field">
                <label htmlFor="store-project">{t('env.store.project')}</label>
                <input id="store-project" className="input mono" value={project} disabled={locked} spellCheck={false} onChange={(event) => setProject(event.target.value.trim())} />
              </div>
              <div className="field">
                <label htmlFor="store-prefix">{t('env.store.prefix')}</label>
                <input id="store-prefix" className="input mono" value={prefix} disabled={locked} spellCheck={false} onChange={(event) => setPrefix(event.target.value.trim())} />
                <span className="xs muted">{t('env.store.prefixHint', { example: `${prefix}production-DATABASE_URL` })}</span>
              </div>
              <div className="field">
                <label htmlFor="store-locations">{t('env.store.locations')}</label>
                <input id="store-locations" className="input mono" value={locations} placeholder="europe-west1" spellCheck={false} onChange={(event) => setLocations(event.target.value)} />
                <span className="xs muted">{t('env.store.locationsHint')}</span>
              </div>
            </div>
            <p className="xs muted">{t('env.store.gcpRoles')}</p>
          </>
        ) : (
          <>
            <div className="form-grid">
              <div className="field full">
                <label htmlFor="store-address">{t('env.store.address')}</label>
                <input id="store-address" className="input mono" value={address} disabled={locked} placeholder="https://vault.example.com:8200" spellCheck={false} onChange={(event) => setAddress(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="store-mount">{t('env.store.mount')}</label>
                <input id="store-mount" className="input mono" value={mount} disabled={locked} spellCheck={false} onChange={(event) => setMount(event.target.value.trim())} />
              </div>
              <div className="field">
                <label htmlFor="store-path">{t('env.store.path')}</label>
                <input id="store-path" className="input mono" value={path} disabled={locked} spellCheck={false} onChange={(event) => setPath(event.target.value.trim())} />
                <span className="xs muted">{t('env.store.pathHint')}</span>
              </div>
              <div className="field">
                <label htmlFor="store-auth">{t('env.store.auth')}</label>
                <SelectBox id="store-auth" className="select" value={auth} onChange={(event) => setAuth(event.target.value)}>
                  <option value="approle">{t('env.store.auth.approle')}</option>
                  <option value="token">{t('env.store.auth.token')}</option>
                </SelectBox>
              </div>
              {auth === 'approle' ? (
                <div className="field">
                  <label htmlFor="store-role">{t('env.store.roleId')}</label>
                  <input id="store-role" className="input mono" value={roleId} spellCheck={false} onChange={(event) => setRoleId(event.target.value.trim())} />
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="store-secret">{auth === 'approle' ? t('env.store.secretId') : t('env.store.token')}</label>
                <PasswordInput id="store-secret" className="input" value={secret} autoComplete="new-password" placeholder={store ? t('env.entry.keep') : ''} onChange={(event) => setSecret(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="store-namespace">{t('env.store.namespace')}</label>
                <input id="store-namespace" className="input mono" value={namespace} disabled={locked} spellCheck={false} onChange={(event) => setNamespace(event.target.value.trim())} />
                <span className="xs muted">{t('env.store.namespaceHint')}</span>
              </div>
            </div>
            <details className="env-details">
              <summary>{t('env.store.ca')}</summary>
              <textarea className="textarea" rows={4} value={ca} spellCheck={false} aria-label={t('env.store.ca')} placeholder="-----BEGIN CERTIFICATE-----" onChange={(event) => setCa(event.target.value)} />
            </details>
          </>
        )}
        {locked ? <p className="xs muted">{t('env.store.lockedPlace')}</p> : null}
        <ErrorLine error={failure?.error} detail={failure?.detail} />
      </div>
    </Modal>
  );
}
