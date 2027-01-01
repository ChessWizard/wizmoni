import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { readFont } from '@/core/drawing/font';
import type { Picture, PictureFonts } from '@/core/drawing/raster';
import { drawingPicture } from '@/core/drawing/raster';
import type { Drawing } from '@/core/drawing/shapes';
import { crc32 } from '@/services/reports/zip';

let fonts: PictureFonts | null | undefined;

function pictureFonts(): PictureFonts | null {
  if (fonts === undefined) {
    const read = (name: string) => readFont(readFileSync(join(process.cwd(), 'src/services/documents/fonts', name)));
    try {
      fonts = { regular: read('Inter-Regular.ttf'), bold: read('Inter-SemiBold.ttf') };
    } catch {
      fonts = null;
    }
  }
  return fonts;
}

function part(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const whole = Buffer.alloc(body.length + 8);
  whole.writeUInt32BE(data.length, 0);
  body.copy(whole, 4);
  whole.writeUInt32BE(crc32(body), body.length + 4);
  return whole;
}

export function pngOf(picture: Picture): Buffer {
  const row = picture.width * 3;
  const raw = Buffer.alloc((row + 1) * picture.height);
  for (let y = 0; y < picture.height; y += 1) {
    const at = y * (row + 1);
    raw[at] = y ? 2 : 0;
    for (let x = 0; x < row; x += 1) raw[at + 1 + x] = y ? picture.rgb[y * row + x] - picture.rgb[(y - 1) * row + x] : picture.rgb[x];
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(picture.width, 0);
  head.writeUInt32BE(picture.height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), part('IDAT', deflateSync(raw, { level: 8 })), part('IEND', Buffer.alloc(0))]);
}

/** A drawing as a PNG picture, or null when the letters for it cannot be read. */
export function drawingPng(drawing: Drawing, scale = 2): Buffer | null {
  const known = pictureFonts();
  return known ? pngOf(drawingPicture(drawing, known, { scale })) : null;
}
