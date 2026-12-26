import { FILE_LIMITS, IMAGE_EDGE, IMAGE_TYPES, extensionOf } from '@/core/files/model';

export class PrepareFailed extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number>,
  ) {
    super(key);
  }
}

const PICTURES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'avif', 'tif', 'tiff'];

export function isPicture(file: File): boolean {
  return (file.type.startsWith('image/') && file.type !== 'image/svg+xml') || PICTURES.includes(extensionOf(file.name));
}

async function drawn(bitmap: ImageBitmap, scale: number, type: string, quality?: number): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  if (type === 'image/jpeg') {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

export async function prepareFile(file: File, name: string): Promise<{ body: Blob; name: string }> {
  if (!isPicture(file)) {
    if (file.size > FILE_LIMITS.pdf) throw new PrepareFailed('files.error.size', { name, limit: Math.floor(FILE_LIMITS.pdf / 1_000_000) });
    return { body: file, name };
  }
  const accepted = (IMAGE_TYPES as readonly string[]).includes(file.type);
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bitmap) {
    if (accepted) return { body: file, name };
    throw new PrepareFailed(/^hei[cf]$/.test(extensionOf(name)) || /hei[cf]/.test(file.type) ? 'files.error.heic' : 'files.error.type', { name });
  }
  try {
    const edge = Math.max(bitmap.width, bitmap.height);
    const fits = edge <= IMAGE_EDGE && file.size <= FILE_LIMITS.image;
    if (accepted && (fits || (file.type === 'image/gif' && file.size <= FILE_LIMITS.image && edge <= FILE_LIMITS.side))) return { body: file, name };
    const scale = Math.min(1, IMAGE_EDGE / edge);
    const lossless = file.type === 'image/png' ? await drawn(bitmap, scale, 'image/png') : null;
    const body = lossless && lossless.size <= FILE_LIMITS.image ? lossless : await drawn(bitmap, scale, 'image/jpeg', 0.9);
    if (!body) throw new PrepareFailed('files.error.type', { name });
    const extension = body.type === 'image/png' ? 'png' : 'jpg';
    const stem = name.replace(/\.[^.]+$/, '') || 'image';
    return { body, name: `${stem}.${extension}` };
  } finally {
    bitmap.close();
  }
}
