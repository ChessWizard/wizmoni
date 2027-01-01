'use client';

import { useRef, useState } from 'react';
import useSWR from 'swr';
import type { PictureView } from '@/core/pictures/model';
import { PICTURE_ACCEPT, PICTURE_BYTES_HEAVY, isPictureRef } from '@/core/pictures/model';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { PictureShown } from './picture-shown';
import { PICTURES, PictureFailed, deletePicture, readPictures, uploadPicture } from './upload';

interface PictureFieldProps {
  id?: string;
  label: string;
  value: string;
  usual?: string;
  placeholder?: string;
  onChange: (value: string) => void;
}

export function PictureField({ id, label, value, usual = '', placeholder = 'https://acme.com/logo.svg', onChange }: PictureFieldProps) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const picker = useRef<HTMLInputElement>(null);
  const [isOver, setOver] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [isChoosing, setChoosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shown = value || usual;
  const { data: pictures, mutate, isLoading } = useSWR(isChoosing || isPictureRef(shown) ? PICTURES : null, readPictures);
  const known = pictures?.find((picture) => picture.ref === shown);

  const take = async (file: File | undefined) => {
    if (!file || isBusy) return;
    setBusy(true);
    setProblem(null);
    try {
      const picture = await uploadPicture(file);
      await mutate((before) => [picture, ...(before ?? []).filter((item) => item.id !== picture.id)], { revalidate: false });
      onChange(picture.ref);
      setChoosing(false);
    } catch (error) {
      setProblem(error instanceof PictureFailed ? translateDynamic(locale, error.key, error.params, error.key) : t('pictures.error.network'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cn('picture-field', isOver && 'is-over')}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void take(event.dataTransfer.files[0]);
      }}
      onPaste={(event) => {
        const [file] = event.clipboardData.files;
        if (!file) return;
        event.preventDefault();
        void take(file);
      }}
    >
      <button type="button" className={cn('picture-shown', !value && 'is-usual')} disabled={isBusy} title={t('pictures.upload')} aria-label={`${label}: ${t('pictures.upload')}`} onClick={() => picker.current?.click()}>
        {isBusy ? <Icon name="refresh" size={20} className="spin" /> : <PictureShown value={shown} />}
      </button>
      <div className="picture-side">
        <span className="picture-acts">
          <button type="button" className="btn btn-sm" disabled={isBusy} onClick={() => picker.current?.click()}>
            <Icon name="upload" size={13} />
            {t(isBusy ? 'pictures.uploading' : 'pictures.upload')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" aria-expanded={isChoosing} onClick={() => setChoosing(!isChoosing)}>
            {t('pictures.choose')}
          </button>
          {value ? (
            <button type="button" className="icon-btn" title={t('pictures.remove')} aria-label={`${label}: ${t('pictures.remove')}`} onClick={() => onChange('')}>
              <Icon name="x" size={14} />
            </button>
          ) : null}
        </span>
        {isPictureRef(value) ? (
          <span className="xs muted trunc" title={known?.name}>
            {known ? <PictureAbout picture={known} /> : null}
          </span>
        ) : (
          <input id={id} className="input mono" inputMode="url" value={value} placeholder={isPictureRef(usual) ? t('pictures.usual') : usual || placeholder} aria-label={`${label}: ${t('pictures.address')}`} spellCheck={false} onChange={(event) => onChange(event.target.value)} />
        )}
      </div>
      <input
        ref={picker}
        type="file"
        accept={PICTURE_ACCEPT}
        hidden
        onChange={(event) => {
          void take(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {isChoosing ? <Library pictures={pictures} isLoading={isLoading} chosen={shown} onChoose={(picture) => { onChange(picture.ref); setChoosing(false); }} onGone={() => void mutate()} /> : null}
      {known && known.size > PICTURE_BYTES_HEAVY ? <span className="hint">{t('pictures.heavy', { size: format.bytes(known.size) })}</span> : null}
      {problem ? (
        <span className="error-text xs" role="alert">
          {problem}
        </span>
      ) : null}
    </div>
  );
}

function PictureAbout({ picture }: { picture: PictureView }) {
  const t = useTranslator();
  const format = useFormat();
  return <>{[picture.name, format.bytes(picture.size), picture.width && picture.height ? `${picture.width}×${picture.height}` : null, picture.isMoving ? t('pictures.moves') : null].filter(Boolean).join(' · ')}</>;
}

function Library({ pictures, isLoading, chosen, onChoose, onGone }: { pictures: PictureView[] | undefined; isLoading: boolean; chosen: string; onChoose: (picture: PictureView) => void; onGone: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  if (!pictures?.length) return <p className="hint picture-library-none">{t(isLoading ? 'pictures.reading' : 'pictures.none')}</p>;
  return (
    <ul className="picture-library">
      {pictures.map((picture) => (
        <li key={picture.id} className={cn(picture.ref === chosen && 'is-on')}>
          <button type="button" className="picture-shown" title={picture.name} aria-label={picture.name} aria-pressed={picture.ref === chosen} onClick={() => onChoose(picture)}>
            <PictureShown value={picture.ref} />
          </button>
          <ConfirmButton
            icon="trash"
            small
            variant="ghost"
            label={<span className="sr-only">{t('pictures.deleteOne', { name: picture.name })}</span>}
            title={t('pictures.deleteOne', { name: picture.name })}
            confirmLabel={t('common.delete')}
            body={<p>{t('pictures.deleteBody')}</p>}
            onConfirm={async () => {
              await deletePicture(picture.id).catch((error: unknown) => {
                throw error instanceof PictureFailed ? new Error(translateDynamic(locale, error.key, error.params, error.key)) : error;
              });
              onGone();
            }}
          />
        </li>
      ))}
    </ul>
  );
}
