export interface Chunk {
  position: number;
  heading: string;
  text: string;
  hash: string;
}

export const CHUNK_CHARS = 1400;
export const CHUNK_OVERLAP = 200;

export function textHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x5bd1e995);
    h3 = Math.imul(h3 ^ code, 0x27d4eb2d);
    h4 = Math.imul(h4 ^ code, 0x165667b1);
  }
  const hex = (value: number) => ((value ^ text.length) >>> 0).toString(16).padStart(8, '0');
  return `${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}`;
}

interface Block {
  heading: string;
  text: string;
}

function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  let heading = '';
  let fence = false;
  let current: string[] = [];
  const flush = () => {
    const text = current.join('\n').trim();
    if (text) blocks.push({ heading, text });
    current = [];
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const title = !fence ? /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (title) {
      flush();
      heading = title[2].trim();
      current.push(line);
      continue;
    }
    if (!fence && !line.trim()) {
      current.push('');
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

function splitLong(text: string, size: number, overlap: number): string[] {
  if (text.length <= size) return [text];
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const window = text.slice(start, end);
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('. '), window.lastIndexOf('\n'));
      if (cut > size * 0.5) end = start + cut + 1;
    }
    parts.push(text.slice(start, end).trim());
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return parts.filter(Boolean);
}

export function chunkMarkdown(markdown: string, options: { size?: number; overlap?: number; title?: string } = {}): Chunk[] {
  const size = options.size ?? CHUNK_CHARS;
  const overlap = options.overlap ?? CHUNK_OVERLAP;
  const pieces: { heading: string; text: string }[] = [];
  let buffer: Block | null = null;
  for (const block of blocksOf(markdown)) {
    if (buffer && buffer.text.length + block.text.length + 2 <= size) {
      buffer = { heading: buffer.heading || block.heading, text: `${buffer.text}\n\n${block.text}` };
      continue;
    }
    if (buffer) pieces.push(buffer);
    buffer = block;
  }
  if (buffer) pieces.push(buffer);
  const out: Chunk[] = [];
  for (const piece of pieces) {
    for (const text of splitLong(piece.text, size, overlap)) {
      const heading = piece.heading || options.title || '';
      out.push({ position: out.length, heading, text, hash: textHash(`${heading}\n${text}`) });
    }
  }
  return out;
}

export function passageOf(title: string, chunk: Pick<Chunk, 'heading' | 'text'>): string {
  const head = [title, chunk.heading && chunk.heading !== title ? chunk.heading : ''].filter(Boolean).join(' › ');
  return head ? `${head}\n\n${chunk.text}` : chunk.text;
}
