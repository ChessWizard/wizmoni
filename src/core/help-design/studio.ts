import { cleanCustomCss } from './css';
import type { Block, BlockType, Components, Design, Palette } from './model';
import { CUSTOM_CSS_MAX, designSchema, moveItem, newBlock, parseDesign } from './model';
import { presetOf } from './presets';

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  mark: string | null;
}

export const HISTORY_LIMIT = 80;

export function historyOf<T>(value: T): History<T> {
  return { past: [], present: value, future: [], mark: null };
}

export function commit<T>(history: History<T>, next: T, mark: string | null = null, limit = HISTORY_LIMIT): History<T> {
  if (next === history.present) return history;
  if (mark && mark === history.mark) return { ...history, present: next, future: [] };
  return { past: [...history.past, history.present].slice(-limit), present: next, future: [], mark };
}

export function undo<T>(history: History<T>): History<T> {
  if (!history.past.length) return history;
  return { past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future], mark: null };
}

export function redo<T>(history: History<T>): History<T> {
  if (!history.future.length) return history;
  return { past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1), mark: null };
}

export function sameDesign(a: Design, b: Design): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function addBlock(design: Design, type: BlockType, at: number = design.blocks.length): { design: Design; id: string } {
  const block = newBlock(
    type,
    design.blocks.map((item) => item.id),
  );
  const blocks = [...design.blocks];
  blocks.splice(Math.max(0, Math.min(at, blocks.length)), 0, block);
  return { design: { ...design, blocks }, id: block.id };
}

export function updateBlock(design: Design, id: string, patch: Partial<Omit<Block, 'id' | 'type'>>): Design {
  return { ...design, blocks: design.blocks.map((block) => (block.id === id ? { ...block, ...patch } : block)) };
}

export function removeBlock(design: Design, id: string): Design {
  return { ...design, blocks: design.blocks.filter((block) => block.id !== id) };
}

export function moveBlock(design: Design, id: string, to: number): Design {
  const from = design.blocks.findIndex((block) => block.id === id);
  if (from < 0) return design;
  return { ...design, blocks: moveItem(design.blocks, from, to) };
}

export function setBlockText(block: Block, field: 'title' | 'body', language: string, value: string): Block {
  const next = { ...block[field] };
  if (value) next[language] = value;
  else delete next[language];
  return { ...block, [field]: next };
}

export function setPalette(design: Design, mode: 'light' | 'dark', key: keyof Palette, value: string): Design {
  return { ...design, [mode]: { ...design[mode], [key]: value } };
}

export function setComponent<K extends keyof Components>(design: Design, part: K, patch: Partial<Components[K]>): Design {
  return { ...design, components: { ...design.components, [part]: { ...design.components[part], ...patch } } };
}

function uniqueIds(blocks: readonly Block[]): Block[] {
  const taken: string[] = [];
  return blocks.map((block) => {
    const id = taken.includes(block.id) ? newBlock(block.type, taken).id : block.id;
    taken.push(id);
    return id === block.id ? block : { ...block, id };
  });
}

export function prepareDesign(value: unknown): { design: Design } | { error: string } {
  const parsed = designSchema.safeParse(value);
  if (!parsed.success) return { error: 'help.design.error.invalid' };
  const css = parsed.data.customCss.slice(0, CUSTOM_CSS_MAX);
  const customCss = css.trim() ? cleanCustomCss(css) : '';
  if (css.trim() && !customCss) return { error: 'help.design.error.css' };
  return { design: { ...parsed.data, blocks: uniqueIds(parsed.data.blocks), customCss } };
}

export function dropIndex(from: number, over: number, after: boolean): number {
  const target = over + (after ? 1 : 0);
  return from < target ? target - 1 : target;
}

export function presetBase(id: string, accent: string | null): Design {
  return id === 'default' ? parseDesign({}, accent) : presetOf(id).design;
}

export function choosePreset(current: Design, id: string, accent: string | null, keepBlocks: boolean): Design {
  const base = presetBase(id, accent);
  return { ...base, blocks: keepBlocks ? current.blocks : base.blocks, customCss: current.customCss };
}
