'use client';

import { useState } from 'react';
import type { KeyState } from '@/core/onprem/model';
import { looksPrivate } from '@/core/onprem/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { KeyView, PlaceChoice, ProductView } from '@/services/onprem/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton, CopyButton, DialogButtons, Modal } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { Flash } from '@/features/onprem/components/onprem-bits';
import { Problem, useConfirmed, useRun, useSince } from '@/features/onprem/components/onprem-bits';
import { activateKeyAction, addReleaseKeyAction, createLicenceKeyAction, createPublishTokenAction, retireKeyAction, revokePublishTokenAction } from '../actions';

const KEY_TONE: Record<KeyState, Tone> = { next: 'info', active: 'ok', accepted: 'accent', retired: 'muted' };

const addressOf = (product: ProductView) => product.address ?? 'https://updates.example.com';
const download = (product: ProductView) => `curl -fsSLO ${addressOf(product)}/api/onprem/tool/release/${product.tool}`;

function KeyRow({ product, row, onFlash }: { product: ProductView; row: KeyView; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const confirmed = useConfirmed();
  const licence = row.purpose === 'licence';
  const retirable = row.state !== 'retired' && !(licence && (row.state === 'active' || row.uses > 0));
  return (
    <li className="env-token-row" data-state={row.state}>
      <div className="grow">
        <div className="row wrap">
          <code className="small">{row.kid}</code>
          <Chip tone={KEY_TONE[row.state]} title={t(`products.keyState.${row.state}Hint`)}>
            {t(`products.keyState.${row.state}`)}
          </Chip>
          {licence && row.state !== 'retired' ? <Chip>{row.external || row.place ? t('products.key.in', { place: row.place || '—' }) : t('products.key.inWizmoni')}</Chip> : null}
        </div>
        <p className="xs muted break">
          SHA-256 <span className="mono">{row.fingerprint}</span>
        </p>
        <p className="xs muted">
          {[t(licence ? 'products.key.licences' : 'products.key.releases', { count: row.uses }), row.createdBy ? t('products.key.by', { date: format.date(row.createdAt), name: row.createdBy }) : format.date(row.createdAt), row.retiredAt ? t('products.key.retiredAt', { date: format.date(row.retiredAt) }) : ''].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="row wrap op-end">
        {row.state === 'retired' ? null : <CopyButton text={row.publicKey} label={t('products.key.copyPublic')} />}
        {allowed('products.keys') && row.state === 'next' ? (
          <ConfirmButton
            label={t('products.key.activate')}
            title={t('products.key.activateTitle', { key: row.kid })}
            body={t('products.key.activateBody')}
            confirmLabel={t('products.key.activate')}
            icon="check"
            small
            variant="primary"
            onConfirm={async () => {
              await confirmed(activateKeyAction(product.id, row.id));
              onFlash({ tone: 'ok', text: t('products.saved.keyActivated') });
            }}
          />
        ) : null}
        {allowed('products.keys') && retirable ? (
          <ConfirmButton
            label={t('products.key.retire')}
            title={t('products.key.retireTitle', { key: row.kid })}
            body={t(licence ? 'products.key.retireLicence' : 'products.key.retireRelease')}
            confirmLabel={t('products.key.retire')}
            icon="x"
            small
            variant="danger"
            onConfirm={async () => {
              await confirmed(retireKeyAction(product.id, row.id));
              onFlash({ tone: 'ok', text: t('products.saved.keyRetired') });
            }}
          />
        ) : null}
      </div>
    </li>
  );
}

function LicenceKeyDialog({ product, stores, rotating, onClose, onDone }: { product: ProductView; stores: PlaceChoice[]; rotating: boolean; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [storeId, setStoreId] = useState('');
  const { pending, failure, run } = useRun();
  return (
    <Modal open onClose={onClose} title={t(rotating ? 'products.key.rotateTitle' : 'products.key.newTitle')} footer={<DialogButtons form="product-key" onCancel={onClose} pending={pending} icon="key" label={t('products.key.create')} />}>
      <form
        id="product-key"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => createLicenceKeyAction(product.id, storeId || null),
            (outcome) => onDone({ tone: 'ok', text: t((outcome && 'ok' in outcome ? outcome.ok : 'products.saved.keyActive') as MessageKey) }),
          );
        }}
      >
        <p className="small muted">{t(rotating ? 'products.key.rotateBody' : 'products.key.newBody')}</p>
        <div className="field">
          <label htmlFor="product-key-store">{t('products.key.store')}</label>
          <SelectBox id="product-key-store" className="select" value={storeId} onChange={(event) => setStoreId(event.target.value)}>
            <option value="">{t('products.key.storeOwn')}</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name} · {store.project}
              </option>
            ))}
          </SelectBox>
          <span className="xs muted">{t(storeId ? 'products.key.storeHint' : 'products.key.storeOwnHint')}</span>
        </div>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

function ReleaseKeyDialog({ product, onClose, onDone }: { product: ProductView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [text, setText] = useState('');
  const { pending, failure, run } = useRun();
  const secret = looksPrivate(text);
  return (
    <Modal open size="lg" onClose={onClose} title={t('products.releaseKey.title')} footer={<DialogButtons form="product-release-key" onCancel={onClose} pending={pending} disabled={!text.trim() || secret} icon="check" label={t('products.releaseKey.add')} />}>
      <form
        id="product-release-key"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => addReleaseKeyAction(product.id, text).then((outcome) => outcome ?? { ok: '' }),
            () => onDone({ tone: 'ok', text: t('products.saved.releaseKey') }),
          );
        }}
      >
        <p className="small">{t('products.releaseKey.body')}</p>
        <CommandBlock command={download(product)} />
        <CommandBlock command={`sh ${product.tool} keygen --out release-key.pem`} />
        <div className="field">
          <label htmlFor="product-release-key-text">{t('products.releaseKey.public')}</label>
          <textarea id="product-release-key-text" className="input mono" rows={5} required maxLength={10000} spellCheck={false} placeholder="-----BEGIN PUBLIC KEY-----" value={secret ? '' : text} onChange={(event) => setText(event.target.value)} />
        </div>
        {secret ? <Notice tone="crit">{t('products.error.privateKey')}</Notice> : null}
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

function Publishing({ product, onFlash }: { product: ProductView; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const since = useSince();
  const confirmed = useConfirmed();
  const [token, setToken] = useState<string | null>(null);
  const { pending, failure, run } = useRun();
  return (
    <Panel
      title={t('products.publish.title')}
      icon="rocket"
      actions={
        allowed('products.registry') ? (
          product.publish ? (
            <>
              <ConfirmButton
                label={t('products.publish.renew')}
                title={t('products.publish.renewTitle')}
                body={t('products.publish.renewBody')}
                confirmLabel={t('products.publish.renew')}
                icon="refresh"
                small
                onConfirm={async () => setToken((await confirmed(createPublishTokenAction(product.id))).token)}
              />
              <ConfirmButton
                label={t('products.publish.revoke')}
                title={t('products.publish.revokeTitle')}
                body={t('products.publish.revokeBody')}
                confirmLabel={t('products.publish.revoke')}
                icon="x"
                small
                variant="danger"
                onConfirm={async () => {
                  await confirmed(revokePublishTokenAction(product.id));
                  setToken(null);
                  onFlash({ tone: 'ok', text: t('products.saved.tokenRevoked') });
                }}
              />
            </>
          ) : (
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={() => run(() => createPublishTokenAction(product.id), (outcome) => setToken(outcome.token))}>
              <Icon name={pending ? 'refresh' : 'key'} size={14} className={pending ? 'spin' : undefined} />
              {t('products.publish.create')}
            </button>
          )
        ) : null
      }
    >
      <div className="stack">
        <p className="small muted">{t('products.publish.body')}</p>
        {product.publish ? <p className="small">{product.publish.usedAt ? t('products.publish.used', { prefix: `${product.publish.prefix}…`, time: since(product.publish.usedAt) }) : t('products.publish.unused', { prefix: `${product.publish.prefix}…` })}</p> : null}
        {token ? (
          <>
            <Notice tone="warn">{t('products.publish.once')}</Notice>
            <div className="env-token">
              <code className="small break">{token}</code>
              <CopyButton text={token} />
            </div>
          </>
        ) : null}
        <Problem failure={failure} />
        <details className="env-details">
          <summary>{t('products.publish.how')}</summary>
          <ol className="steps op-numbered">
            <li>
              <p className="small">{t('products.publish.step.tool')}</p>
              <CommandBlock command={download(product)} />
            </li>
            <li>
              <p className="small">{t('products.publish.step.prepare')}</p>
              <CommandBlock command={`sh ${product.tool} prepare release.json --version 1.6.0 --files deploy`} />
            </li>
            <li>
              <p className="small">{t('products.publish.step.sign')}</p>
              <CommandBlock command={`sh ${product.tool} sign`} />
            </li>
            <li>
              <p className="small">{t('products.publish.step.publish')}</p>
              <CommandBlock command={`sh ${product.tool} publish --to ${addressOf(product)}`} />
            </li>
          </ol>
        </details>
      </div>
    </Panel>
  );
}

export function ProductKeys({ product, stores, onFlash }: { product: ProductView; stores: PlaceChoice[]; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [open, setOpen] = useState<'licence' | 'release' | null>(null);
  const licence = product.keys.filter((key) => key.purpose === 'licence');
  const release = product.keys.filter((key) => key.purpose === 'release');
  const signing = licence.some((key) => key.state === 'active');
  const waiting = licence.some((key) => key.state === 'next');
  const own = licence.some((key) => key.state === 'active' && !key.external);
  const done = (flash: Flash) => {
    setOpen(null);
    onFlash(flash);
  };
  return (
    <>
      <Panel
        title={t('products.licenceKeys.title')}
        icon="shield"
        actions={
          allowed('products.keys') && !waiting ? (
            <button type="button" className={signing ? 'btn btn-sm' : 'btn btn-sm btn-primary'} onClick={() => setOpen('licence')}>
              <Icon name={signing ? 'refresh' : 'plus'} size={14} />
              {t(signing ? 'products.key.rotate' : 'products.key.create')}
            </button>
          ) : null
        }
      >
        <div className="stack">
          <p className="small muted">{t('products.licenceKeys.body')}</p>
          {waiting ? <Notice>{t('products.licenceKeys.next')}</Notice> : null}
          {own ? <p className="env-hint"><Icon name="info" size={14} />{t('products.licenceKeys.own')}</p> : null}
          {licence.length ? (
            <ul className="env-tokens">
              {licence.map((row) => (
                <KeyRow key={row.id} product={product} row={row} onFlash={onFlash} />
              ))}
            </ul>
          ) : (
            <Notice tone="warn">{t('products.licenceKeys.none')}</Notice>
          )}
        </div>
      </Panel>
      <Panel
        title={t('products.releaseKeys.title')}
        icon="package"
        actions={
          allowed('products.keys') ? (
            <button type="button" className={release.length ? 'btn btn-sm' : 'btn btn-sm btn-primary'} onClick={() => setOpen('release')}>
              <Icon name="plus" size={14} />
              {t('products.releaseKey.add')}
            </button>
          ) : null
        }
      >
        <div className="stack">
          <p className="small muted">{t('products.releaseKeys.body')}</p>
          {release.length ? (
            <ul className="env-tokens">
              {release.map((row) => (
                <KeyRow key={row.id} product={product} row={row} onFlash={onFlash} />
              ))}
            </ul>
          ) : (
            <Notice tone="warn">{t('products.releaseKeys.none')}</Notice>
          )}
        </div>
      </Panel>
      <Publishing product={product} onFlash={onFlash} />
      {open === 'licence' ? <LicenceKeyDialog product={product} stores={stores} rotating={signing} onClose={() => setOpen(null)} onDone={done} /> : null}
      {open === 'release' ? <ReleaseKeyDialog product={product} onClose={() => setOpen(null)} onDone={done} /> : null}
    </>
  );
}
