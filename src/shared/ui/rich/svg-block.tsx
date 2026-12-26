'use client';

import { useTranslator } from '@/shared/i18n/provider';
import { RichFigure } from './figure';

export function SvgPicture({ source, label }: { source: string; label: string }) {
  return (
    <div className="rich-paper">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`} alt={label} />
    </div>
  );
}

export function SvgBlock({ source }: { source: string }) {
  const t = useTranslator();
  const title = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(source)?.[1]?.trim() || t('rich.drawing');
  return (
    <RichFigure title={title} source={source} lang="svg" large={<SvgPicture source={source} label={title} />}>
      <SvgPicture source={source} label={title} />
    </RichFigure>
  );
}
