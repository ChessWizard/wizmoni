export interface TarFile {
  name: string;
  data: Uint8Array;
  mode?: number;
}

const BLOCK = 512;

function header(file: TarFile, at: number): Buffer {
  if (Buffer.byteLength(file.name) > 99) throw new Error(`The name ${file.name} is too long for the package.`);
  const block = Buffer.alloc(BLOCK);
  const octal = (value: number, length: number) => `${value.toString(8).padStart(length - 1, '0')}\0`;
  block.write(file.name, 0, 'utf8');
  block.write(octal(file.mode ?? 0o644, 8), 100);
  block.write(octal(0, 8), 108);
  block.write(octal(0, 8), 116);
  block.write(octal(file.data.byteLength, 12), 124);
  block.write(octal(Math.floor(at / 1000), 12), 136);
  block.write('        ', 148);
  block.write('0', 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

export function tarOf(files: readonly TarFile[], at = Date.now()): Uint8Array<ArrayBuffer> {
  const parts: Buffer[] = [];
  for (const file of files) {
    parts.push(header(file, at), Buffer.from(file.data));
    const rest = file.data.byteLength % BLOCK;
    if (rest) parts.push(Buffer.alloc(BLOCK - rest));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return new Uint8Array(Buffer.concat(parts));
}
