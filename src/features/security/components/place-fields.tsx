'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { CloudId } from '@/core/providers/registry';
import type { CloudPlaceKind } from '@/core/security/cloud-places';
import { CLOUD_PLACES } from '@/core/security/cloud-places';
import { useTranslator } from '@/shared/i18n/provider';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { placeChoicesAction } from '../block-actions';
import { Outcome } from './scan-bits';

export interface AccountOption {
  cloud: CloudId;
  account: string;
  credentialId: string | null;
  label: string;
}

export interface CloudDraft {
  account: string;
  target: string;
}

export function accountKey({ account, credentialId }: Pick<AccountOption, 'account' | 'credentialId'>): string {
  return `${credentialId ?? ''} ${account}`;
}

/** What the fields of a cloud place start with: the account when there is only one to choose, and Google's own network name. */
export function startOf(kind: CloudPlaceKind, accounts: readonly AccountOption[], before = ''): CloudDraft {
  const own = accounts.filter((item) => item.cloud === CLOUD_PLACES[kind].cloud);
  const kept = own.find((item) => accountKey(item) === before) ?? (own.length === 1 ? own[0] : undefined);
  return { account: kept ? accountKey(kept) : '', target: kind === 'gcp_firewall' ? 'default' : '' };
}

export function CloudFields({ id, projectId, slug, kind, draft, accounts, onDraft, onLeave }: { id: string; projectId: string; slug: string; kind: CloudPlaceKind; draft: CloudDraft; accounts: readonly AccountOption[]; onDraft: (draft: CloudDraft, whole: boolean) => void; onLeave: () => void }) {
  const t = useTranslator();
  const { cloud } = CLOUD_PLACES[kind];
  const own = accounts.filter((item) => item.cloud === cloud);
  const chosen = own.find((item) => accountKey(item) === draft.account);
  const { data, isLoading } = useSWR(chosen ? ['block-place-choices', projectId, kind, draft.account] : null, () => placeChoicesAction(projectId, { kind, credentialId: chosen!.credentialId, account: chosen!.account }), { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false });
  const choices = data && 'choices' in data ? data.choices : null;
  if (!own.length && cloud !== 'gcp') {
    return (
      <Notice tone="info">
        {t(`security.places.noConnection.${cloud}`)} <Link href={`/p/${slug}/settings?tab=providers`}>{t('security.places.connect')}</Link>
      </Notice>
    );
  }
  return (
    <>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-account`}>{t(`security.places.account.${cloud}`)}</label>
          {own.length ? (
            <SelectBox id={`${id}-account`} className="select" value={draft.account} onChange={(event) => onDraft({ ...startOf(kind, accounts), account: event.target.value }, true)}>
              <option value="">{t('security.places.choose')}</option>
              {own.map((item) => (
                <option key={accountKey(item)} value={accountKey(item)}>
                  {item.label}
                </option>
              ))}
            </SelectBox>
          ) : (
            <input id={`${id}-account`} className="input mono" value={draft.account} onChange={(event) => onDraft({ ...draft, account: event.target.value.trim() }, false)} onBlur={onLeave} />
          )}
        </div>
        <div className="field">
          <label htmlFor={`${id}-place`}>{t(`security.places.target.${kind}`)}</label>
          {isLoading || choices?.length ? (
            <SelectBox id={`${id}-place`} className="select" disabled={isLoading} value={draft.target} onChange={(event) => onDraft({ ...draft, target: event.target.value }, true)}>
              <option value="">{t(isLoading ? 'security.places.choicesLoading' : 'security.places.choose')}</option>
              {choices && draft.target && !choices.some((choice) => choice.id === draft.target) ? <option value={draft.target}>{draft.target}</option> : null}
              {(choices ?? []).map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {[choice.name, choice.detail, choice.used === 0 ? t('security.places.unused') : ''].filter(Boolean).join(' · ')}
                </option>
              ))}
            </SelectBox>
          ) : (
            <input id={`${id}-place`} className="input mono" value={draft.target} onChange={(event) => onDraft({ ...draft, target: event.target.value.trim() }, false)} onBlur={onLeave} />
          )}
          <span className="hint">{t(choices && !choices.length ? 'security.places.noneFound' : `security.places.targetHint.${kind}`)}</span>
        </div>
      </div>
      {data && 'error' in data ? <Outcome result={data} /> : null}
      <span className="hint">{t(`security.places.rights.${kind}`)}</span>
    </>
  );
}
