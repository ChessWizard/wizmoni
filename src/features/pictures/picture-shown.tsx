'use client';

import { useState } from 'react';
import { isFilm, isPictureRef, pictureFile } from '@/core/pictures/model';
import { withBasePath } from '@/shared/lib/base-path';
import { Icon } from '@/shared/ui/icons';

export const shownAddress = (value: string): string => (isPictureRef(value) ? withBasePath(`/api/pictures/${pictureFile(value)}`) : value);

export function PictureShown({ value, size = 20 }: { value: string; size?: number }) {
  const [gone, setGone] = useState<string | null>(null);
  const address = shownAddress(value);
  if (!value || gone === address) return <Icon name="image" size={size} />;
  const failed = () => setGone(address);
  if (isFilm(address)) return <video key={address} src={address} muted loop autoPlay playsInline onError={failed} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={address} src={address} alt="" referrerPolicy="no-referrer" onError={failed} />;
}
