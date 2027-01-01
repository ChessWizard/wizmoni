const encoder = new TextEncoder();

const CRC = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface PackedFile {
  path: string;
  content: string | Uint8Array;
}

export function writeZip(files: readonly PackedFile[], at = new Date()): Uint8Array<ArrayBuffer> {
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const day = ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const rows = files.map(({ path, content }) => ({ name: encoder.encode(path), data: typeof content === 'string' ? encoder.encode(content) : content }));
  const locals = rows.reduce((all, { name, data }) => all + 30 + name.length + data.length, 0);
  const centrals = rows.reduce((all, { name }) => all + 46 + name.length, 0);
  const out = new Uint8Array(locals + centrals + 22);
  const view = new DataView(out.buffer);
  let offset = 0;
  let central = locals;
  for (const { name, data } of rows) {
    const crc = crc32(data);
    const shared = (start: number) => {
      view.setUint16(start, 20, true);
      view.setUint16(start + 2, 0x0800, true);
      view.setUint16(start + 4, 0, true);
      view.setUint16(start + 6, time, true);
      view.setUint16(start + 8, day, true);
      view.setUint32(start + 10, crc, true);
      view.setUint32(start + 14, data.length, true);
      view.setUint32(start + 18, data.length, true);
      view.setUint16(start + 22, name.length, true);
    };
    view.setUint32(offset, 0x04034b50, true);
    shared(offset + 4);
    out.set(name, offset + 30);
    out.set(data, offset + 30 + name.length);
    view.setUint32(central, 0x02014b50, true);
    view.setUint16(central + 4, 20, true);
    shared(central + 6);
    view.setUint32(central + 42, offset, true);
    out.set(name, central + 46);
    offset += 30 + name.length + data.length;
    central += 46 + name.length;
  }
  view.setUint32(central, 0x06054b50, true);
  view.setUint16(central + 8, rows.length, true);
  view.setUint16(central + 10, rows.length, true);
  view.setUint32(central + 12, centrals, true);
  view.setUint32(central + 16, locals, true);
  return out;
}
