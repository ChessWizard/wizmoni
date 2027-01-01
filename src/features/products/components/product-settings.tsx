'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { RegistryKind } from '@/core/onprem/model';
import { REGISTRY_KINDS, registryCloud } from '@/core/onprem/model';
import { checkDraft, chosenPlace, draftOf, scriptPath } from '@/core/onprem/tool';
import { useAllowed } from '@/features/access/components/access-provider';
import type { CloudChoice, ProductView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Kv, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { Failure, Flash } from '@/features/onprem/components/onprem-bits';
import { Problem, useProblem, useRun } from '@/features/onprem/components/onprem-bits';
import { PlaceFields } from '@/features/onprem/components/place-fields';
import { deleteProductAction, savePlaceAction, saveRegistryAction, saveServerAddressAction } from '../actions';
import { ProductForm } from './product-form';

const REGISTRY_EXAMPLES: Record<RegistryKind, { host: string; account: string }> = {
  none: { host: '', account: '' },
  gcp: { host: 'europe-west4-docker.pkg.dev', account: 'image-reader@example-project.iam.gserviceaccount.com' },
  aws: { host: '111122223333.dkr.ecr.eu-central-1.amazonaws.com', account: 'arn:aws:iam::111122223333:role/image-reader' },
  azure: { host: 'example.azurecr.io', account: '' },
  login: { host: 'registry.example.com', account: '' },
};

function RegistryForm({ product, credentials, onSaved }: { product: ProductView; credentials: CloudChoice[]; onSaved: (flash: Flash) => void }) {
  const t = useTranslator();
  const { registry, registryCredential: current } = product;
  const [draft, setDraft] = useState({ kind: registry.kind as RegistryKind, host: registry.host, account: registry.account, username: registry.username, credentialId: current?.id ?? '', secret: '' });
  const { pending, failure, run } = useRun();
  const explain = useProblem();
  const set = (change: Partial<typeof draft>) => setDraft((old) => ({ ...old, ...change }));
  const cloud = registryCloud(draft.kind);
  const unlisted = current && cloud && registry.kind === draft.kind && !credentials.some((item) => item.id === current.id) ? [{ ...current, project: '', cloud }] : [];
  const choices = [...unlisted, ...credentials.filter((item) => item.cloud === cloud)];
  const credentialId = choices.find((item) => item.id === draft.credentialId)?.id ?? choices[0]?.id ?? '';
  const example = REGISTRY_EXAMPLES[draft.kind];
  const change = (kind: RegistryKind) => {
    const stored = kind === registry.kind ? registry : { host: '', account: '', username: '' };
    set({ kind, host: stored.host, account: stored.account, username: stored.username, credentialId: current?.id ?? '' });
  };
  const kept = product.hasRegistrySecret && registry.kind === 'login' && registry.host === draft.host.trim() && registry.username === draft.username.trim();
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => saveRegistryAction(product.id, { kind: draft.kind, host: draft.host, account: draft.account, username: draft.username }, { credentialId: cloud ? credentialId || null : null, secret: draft.kind === 'login' ? draft.secret || null : null }),
          ({ refused }: { ok: string; refused: Failure | null }) => {
            set({ secret: '' });
            onSaved(refused ? { tone: 'warn', text: t('products.registry.savedNoLogin', { reason: explain(refused) }) } : { tone: 'ok', text: t('form.saved') });
          },
        );
      }}
    >
      <Choices name="registry-kind" label={t('products.registry.kind')} value={draft.kind} onChange={change} options={REGISTRY_KINDS.map((kind) => ({ value: kind, title: t(`products.registry.${kind}`), about: t(`products.registry.${kind}Hint`) }))} />
      {draft.kind === 'none' ? null : (
        <div className="form-grid">
          <div className="field">
            <label htmlFor="registry-host">{t('products.registry.host')}</label>
            <input id="registry-host" className="input mono" required value={draft.host} maxLength={200} placeholder={example.host} spellCheck={false} autoComplete="off" onChange={(event) => set({ host: event.target.value })} />
          </div>
          {cloud ? (
            <>
              <div className="field">
                <label htmlFor="registry-credential">{t('products.registry.credential', { cloud: t(`provider.${cloud}`) })}</label>
                <SelectBox id="registry-credential" className="select" value={credentialId} onChange={(event) => set({ credentialId: event.target.value })}>
                  {choices.length ? null : <option value="">{t('products.registry.noCredential', { cloud: t(`provider.${cloud}`) })}</option>}
                  {choices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.project ? `${item.name} · ${item.project}` : item.name}
                    </option>
                  ))}
                </SelectBox>
                <span className="xs muted">{t(`products.registry.credentialHint.${cloud}`)}</span>
              </div>
              {cloud === 'azure' ? null : (
                <div className="field full">
                  <label htmlFor="registry-account">{t(`products.registry.account.${cloud}`)}</label>
                  <input id="registry-account" className="input mono" required value={draft.account} maxLength={200} placeholder={example.account} spellCheck={false} autoComplete="off" onChange={(event) => set({ account: event.target.value })} />
                  <span className="xs muted">{t(`products.registry.accountHint.${cloud}`)}</span>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="registry-username">{t('products.registry.username')}</label>
                <input id="registry-username" className="input" required value={draft.username} maxLength={200} autoComplete="off" spellCheck={false} onChange={(event) => set({ username: event.target.value })} />
              </div>
              <div className="field full">
                <label htmlFor="registry-secret">{t('products.registry.secret')}</label>
                <input id="registry-secret" className="input" type="password" required={!kept} value={draft.secret} maxLength={10000} autoComplete="new-password" placeholder={kept ? t('products.registry.secretKept') : ''} onChange={(event) => set({ secret: event.target.value })} />
                <span className="xs muted">{t('products.registry.secretHint')}</span>
              </div>
            </>
          )}
        </div>
      )}
      {draft.kind === 'login' ? <Notice tone="warn">{t('products.registry.loginWarning')}</Notice> : null}
      <Problem failure={failure} />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending || (cloud !== null && !credentialId)}>
          <Icon name={pending ? 'refresh' : 'check'} size={15} className={pending ? 'spin' : undefined} />
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}

function PlaceForm({ product, onSaved }: { product: ProductView; onSaved: (flash: Flash) => void }) {
  const t = useTranslator();
  const [draft, setDraft] = useState(() => draftOf(product.place));
  const { pending, failure, run } = useRun();
  const { wrong } = checkDraft(product.slug, draft);
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => savePlaceAction(product.id, draft).then((outcome) => outcome ?? { ok: '' }),
          () => onSaved({ tone: 'ok', text: t('form.saved') }),
        );
      }}
    >
      <p className="small muted">{t('products.place.about')}</p>
      <PlaceFields id="product-place" slug={product.slug} draft={draft} wrong={wrong} onChange={setDraft} />
      <Problem failure={failure} />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending || wrong.length > 0}>
          <Icon name={pending ? 'refresh' : 'check'} size={15} className={pending ? 'spin' : undefined} />
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}

function AddressForm({ product, onSaved }: { product: ProductView; onSaved: (flash: Flash) => void }) {
  const t = useTranslator();
  const [address, setAddress] = useState(product.ownAddress);
  const { pending, failure, run } = useRun();
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => saveServerAddressAction(address).then((outcome) => outcome ?? { ok: '' }),
          () => onSaved({ tone: 'ok', text: t('form.saved') }),
        );
      }}
    >
      <p className="small muted">{t('products.address.body')}</p>
      <div className="field">
        <label htmlFor="onprem-address">{t('products.address.label')}</label>
        <input id="onprem-address" className="input mono" type="url" value={address} maxLength={300} placeholder={product.address ?? 'https://updates.example.com'} spellCheck={false} autoComplete="off" onChange={(event) => setAddress(event.target.value)} />
        <span className="xs muted">{product.address && !product.ownAddress ? t('products.address.default', { address: product.address }) : t('products.address.hint')}</span>
      </div>
      <Problem failure={failure} />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <Icon name={pending ? 'refresh' : 'check'} size={15} className={pending ? 'spin' : undefined} />
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}

function DeleteDialog({ product, onClose }: { product: ProductView; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [typed, setTyped] = useState('');
  const { pending, failure, run } = useRun();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('products.delete.title', { product: product.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={pending || typed.trim() !== product.name}
            onClick={() =>
              run(
                () => deleteProductAction(product.id, typed).then((outcome) => outcome ?? { ok: '' }),
                () => router.push('/products'),
              )
            }
          >
            <Icon name={pending ? 'refresh' : 'trash'} size={14} className={pending ? 'spin' : undefined} />
            {t('products.delete.confirm')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small">{t('products.delete.body')}</p>
        <div className="field">
          <label htmlFor="product-delete">{t('products.delete.type', { product: product.name })}</label>
          <input id="product-delete" className="input" value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
        </div>
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}

export function ProductSettings({ product, credentials, onFlash }: { product: ProductView; credentials: CloudChoice[]; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [removing, setRemoving] = useState(false);
  if (!allowed('products.manage'))
    return (
      <Panel title={t('products.settings.title')} icon="settings">
        <Kv
          items={[
            [t('products.field.name'), product.name],
            [t('products.field.lines'), String(product.supportedLines)],
            [t('products.registry.title'), t(`products.registry.${product.registry.kind}`)],
            [t('onprem.place.title'), <span key="script" className="mono break">{scriptPath(chosenPlace(product.slug, product.place))}</span>],
            [t('products.address.label'), product.address ?? '—'],
          ]}
        />
      </Panel>
    );
  return (
    <>
      <Panel title={t('products.settings.title')} icon="settings">
        <ProductForm product={product} onSaved={onFlash} />
      </Panel>
      <Panel title={t('onprem.place.title')} icon="terminal">
        <PlaceForm product={product} onSaved={onFlash} />
      </Panel>
      <Panel title={t('products.registry.title')} icon="package">
        {allowed('products.registry') ? <RegistryForm product={product} credentials={credentials} onSaved={onFlash} /> : <Kv items={[[t('products.registry.title'), t(`products.registry.${product.registry.kind}`)]]} />}
      </Panel>
      <Panel title={t('products.address.title')} icon="globe">
        <AddressForm product={product} onSaved={onFlash} />
      </Panel>
      <Panel title={t('products.delete.panel')} icon="alert">
        <div className="row spread wrap">
          <p className="small muted op-lede">{t(product.installations ? 'products.delete.blocked' : 'products.delete.about', { count: product.installations })}</p>
          <button type="button" className="btn btn-danger" disabled={product.installations > 0} onClick={() => setRemoving(true)}>
            <Icon name="trash" size={15} />
            {t('products.delete.confirm')}
          </button>
        </div>
      </Panel>
      {removing ? <DeleteDialog product={product} onClose={() => setRemoving(false)} /> : null}
    </>
  );
}
