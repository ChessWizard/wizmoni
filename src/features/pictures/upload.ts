import type { PictureView } from '@/core/pictures/model';
import { PICTURE_BYTES_MAX } from '@/core/pictures/model';
import { withBasePath } from '@/shared/lib/base-path';

type Params = Record<string, string | number>;

export class PictureFailed extends Error {
  constructor(
    readonly key: string,
    readonly params: Params = {},
  ) {
    super(key);
    this.name = 'PictureFailed';
  }
}

export const PICTURES = '/api/pictures';

interface Answer {
  pictures?: PictureView[];
  picture?: PictureView;
  ok?: boolean;
  error?: string;
  params?: Params;
}

async function asked(path: string, init: RequestInit, name = ''): Promise<Answer> {
  const response = await fetch(withBasePath(path), init).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as Answer | null | undefined;
  if (response?.ok && answer) return answer;
  throw new PictureFailed(answer?.error ?? (response?.status === 413 ? 'files.error.proxy' : 'pictures.error.network'), { name, ...answer?.params });
}

export const readPictures = async (path: string): Promise<PictureView[]> => (await asked(path, { cache: 'no-store' })).pictures ?? [];

export async function uploadPicture(file: File): Promise<PictureView> {
  const { name } = file;
  if (file.size > PICTURE_BYTES_MAX) throw new PictureFailed('pictures.error.size', { name, limit: PICTURE_BYTES_MAX / 1_000_000 });
  const { picture } = await asked(PICTURES, { method: 'POST', headers: { 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream' }, body: file }, name);
  if (!picture) throw new PictureFailed('pictures.error.network', { name });
  return picture;
}

export const deletePicture = async (id: string): Promise<void> => void (await asked(`${PICTURES}/${id}`, { method: 'DELETE' }));
