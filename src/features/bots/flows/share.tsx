'use client';

import { useState } from 'react';
import { qrSvg } from '@/core/qr';
import type { FlowNumber } from '@/services/bots/flow-views';
import { useTranslator } from '@/shared/i18n/provider';
import { downloadText } from '@/shared/lib/download';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { startLink } from './bits';
import { fileName } from './runs';

function pngOf(svg: string, name: string): void {
  const image = new Image();
  const source = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 1200;
    const context = canvas.getContext('2d');
    if (context) {
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, 0, 1200, 1200);
      const link = document.createElement('a');
      link.href = canvas.toDataURL('image/png');
      link.download = `${name}.png`;
      link.click();
    }
    URL.revokeObjectURL(source);
  };
  image.src = source;
}

export function ShareFlow({ open, name, words, numbers, live, onClose }: { open: boolean; name: string; words: readonly string[]; numbers: readonly FlowNumber[]; live: boolean; onClose: () => void }) {
  const t = useTranslator();
  const usable = numbers.filter((number) => number.phone);
  const [phone, setPhone] = useState('');
  const [word, setWord] = useState('');
  const chosen = usable.find((number) => number.phone === phone) ?? usable.find((number) => number.enabled) ?? usable[0];
  const text = words.includes(word) ? word : (words[0] ?? '');
  const link = chosen ? startLink(chosen.phone, text) : '';
  const svg = open && link ? qrSvg(link, 'M') : null;
  return (
    <Modal open={open} onClose={onClose} title={t('botflow.share.title', { name })}>
      <div className="stack">
        <p className="small muted">{t('botflow.share.lede')}</p>
        {live ? null : <Notice tone="warn">{t('botflow.share.notLive')}</Notice>}
        {!chosen ? <Notice tone="warn">{t('botflow.share.noNumber')}</Notice> : null}
        {!words.length ? <Notice tone="warn">{t('botflow.share.noWord')}</Notice> : null}
        {chosen && words.length ? (
          <>
            {usable.length > 1 || words.length > 1 ? (
              <div className="form-grid">
                {usable.length > 1 ? (
                  <div className="field">
                    <label htmlFor="flow-share-number">{t('botflow.share.number')}</label>
                    <SelectBox id="flow-share-number" className="select" value={chosen.phone} onChange={(event) => setPhone(event.target.value)}>
                      {usable.map((number) => (
                        <option key={number.id} value={number.phone}>
                          {`+${number.phone}`}
                        </option>
                      ))}
                    </SelectBox>
                  </div>
                ) : null}
                {words.length > 1 ? (
                  <div className="field">
                    <label htmlFor="flow-share-word">{t('botflow.share.word')}</label>
                    <SelectBox id="flow-share-word" className="select" value={text} onChange={(event) => setWord(event.target.value)}>
                      {words.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </SelectBox>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="bf-share">
              {svg ? <div className="bf-qr" role="img" aria-label={t('botflow.share.qr')} dangerouslySetInnerHTML={{ __html: svg }} /> : null}
              <div className="stack">
                <div className="cmd">
                  <pre className="code">{link}</pre>
                  <CopyButton text={link} label="" />
                </div>
                <p className="small muted">{t('botflow.share.how', { word: text })}</p>
                {svg ? (
                  <span className="row wrap">
                    <button type="button" className="btn btn-sm" onClick={() => pngOf(svg, fileName(name))}>
                      <Icon name="download" size={14} />
                      PNG
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => downloadText(`${fileName(name)}.svg`, svg, 'image/svg+xml')}>
                      <Icon name="download" size={14} />
                      SVG
                    </button>
                  </span>
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
