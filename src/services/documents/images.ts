import { deflateSync, inflateSync } from 'node:zlib';
import { readImage } from '@/core/files/model';

export interface PdfImage {
  width: number;
  height: number;
  dictionary: string;
  data: Buffer;
  alpha?: Buffer;
}

const PIXELS_MAX = 50_000_000;

function jpegColours(data: Buffer): { colours: number; adobe: boolean } | null {
  let at = 2;
  let adobe = false;
  while (at + 9 < data.length) {
    if (data[at] !== 0xff || data[at + 1] === 0xff) {
      at += 1;
      continue;
    }
    const marker = data[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { colours: data[at + 9], adobe };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      at += 2;
      continue;
    }
    if (marker === 0xee && data.toString('latin1', at + 4, at + 9) === 'Adobe') adobe = true;
    at += 2 + data.readUInt16BE(at + 2);
  }
  return null;
}

interface PngParts {
  width: number;
  height: number;
  bits: number;
  colour: number;
  palette: Buffer | null;
  clear: Buffer | null;
  packed: Buffer;
}

function pngParts(data: Buffer): PngParts | null {
  let at = 8;
  let palette: Buffer | null = null;
  let clear: Buffer | null = null;
  const packed: Buffer[] = [];
  let head: Buffer | null = null;
  while (at + 12 <= data.length) {
    const length = data.readUInt32BE(at);
    const kind = data.toString('latin1', at + 4, at + 8);
    const body = data.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') head = body;
    else if (kind === 'PLTE') palette = body;
    else if (kind === 'tRNS') clear = body;
    else if (kind === 'IDAT') packed.push(body);
    else if (kind === 'IEND') break;
    at += 12 + length;
  }
  if (!head || head.length < 13 || !packed.length || head[12] !== 0) return null;
  return { width: head.readUInt32BE(0), height: head.readUInt32BE(4), bits: head[8], colour: head[9], palette, clear, packed: Buffer.concat(packed) };
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function unfiltered(png: PngParts, channels: number): Buffer | null {
  const step = Math.max(1, (channels * png.bits) >> 3);
  const row = Math.ceil((png.width * channels * png.bits) / 8);
  const raw = inflateSync(png.packed, { maxOutputLength: (row + 1) * png.height + 1_024 });
  if (raw.length < (row + 1) * png.height) return null;
  const out = Buffer.alloc(row * png.height);
  for (let y = 0; y < png.height; y += 1) {
    const kind = raw[y * (row + 1)];
    for (let x = 0; x < row; x += 1) {
      const left = x >= step ? out[y * row + x - step] : 0;
      const up = y ? out[(y - 1) * row + x] : 0;
      const corner = y && x >= step ? out[(y - 1) * row + x - step] : 0;
      let guess = 0;
      if (kind === 1) guess = left;
      else if (kind === 2) guess = up;
      else if (kind === 3) guess = (left + up) >> 1;
      else if (kind === 4) {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[y * row + x] = (raw[y * (row + 1) + 1 + x] + guess) & 0xff;
    }
  }
  return out;
}

function pngImage(data: Buffer): PdfImage | null {
  const png = pngParts(data);
  const channels = png ? CHANNELS[png.colour] : 0;
  if (!png || !channels || png.width * png.height > PIXELS_MAX || (png.colour === 3 && !png.palette)) return null;
  const { width, height, bits, colour, palette, clear } = png;
  const space = colour === 3 ? `[/Indexed /DeviceRGB ${palette!.length / 3 - 1} <${palette!.toString('hex')}>]` : channels >= 3 ? '/DeviceRGB' : '/DeviceGray';
  if (!clear && (colour === 0 || colour === 2 || colour === 3))
    return { width, height, dictionary: `/ColorSpace ${space} /BitsPerComponent ${bits} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${channels} /BitsPerComponent ${bits} /Columns ${width} >>`, data: png.packed };
  const pixels = unfiltered(png, channels);
  if (!pixels) return null;
  if (colour === 3) {
    const row = Math.ceil((width * bits) / 8);
    const alpha = Buffer.alloc(width * height, 255);
    for (let y = 0; y < height; y += 1)
      for (let x = 0; x < width; x += 1) {
        const index = (pixels[y * row + ((x * bits) >> 3)] >> (8 - bits - ((x * bits) & 7))) & ((1 << bits) - 1);
        if (index < clear!.length) alpha[y * width + x] = clear![index];
      }
    return { width, height, dictionary: `/ColorSpace ${space} /BitsPerComponent ${bits} /Filter /FlateDecode`, data: deflateSync(pixels), alpha: deflateSync(alpha) };
  }
  if (colour === 0 || colour === 2) return { width, height, dictionary: `/ColorSpace ${space} /BitsPerComponent ${bits} /Filter /FlateDecode`, data: deflateSync(pixels) };
  const wide = bits === 16 ? 2 : 1;
  const colours = channels - 1;
  const body = Buffer.alloc(width * height * colours);
  const alpha = Buffer.alloc(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const at = index * channels * wide;
    for (let channel = 0; channel < colours; channel += 1) body[index * colours + channel] = pixels[at + channel * wide];
    alpha[index] = pixels[at + colours * wide];
  }
  return { width, height, dictionary: `/ColorSpace ${space} /BitsPerComponent 8 /Filter /FlateDecode`, data: deflateSync(body), alpha: deflateSync(alpha) };
}

/** A PNG or JPEG picture as a PDF image; null for a kind a PDF cannot hold. */
export function pdfImage(data: Buffer): PdfImage | null {
  const facts = readImage(data);
  try {
    if (facts?.mediaType === 'image/jpeg') {
      const found = jpegColours(data);
      if (!found) return null;
      const space = found.colours === 1 ? '/DeviceGray' : found.colours === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      return { width: facts.width, height: facts.height, dictionary: `/ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode${found.colours === 4 && found.adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : ''}`, data };
    }
    return facts?.mediaType === 'image/png' ? pngImage(data) : null;
  } catch {
    return null;
  }
}
