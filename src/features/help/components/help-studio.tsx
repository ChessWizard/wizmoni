'use client';

import { useRouter } from 'next/navigation';
import type { DragEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { BODY_BLOCKS, LIMIT_BLOCKS, LINK_BLOCKS, SECTION_BLOCKS, ownText } from '@/core/help-design/blocks';
import { cleanCustomCss } from '@/core/help-design/css';
import type { Block, BlockType, Components, Design, Palette } from '@/core/help-design/model';
import {
  ARTICLE_LAYOUTS,
  BLOCK_TYPES,
  BUTTON_SHAPES,
  BUTTON_VARIANTS,
  CALLOUT_VARIANTS,
  CUSTOM_CSS_MAX,
  DENSITIES,
  FONTS,
  FOOTER_VARIANTS,
  HEADER_VARIANTS,
  HERO_VARIANTS,
  LIST_VARIANTS,
  MODES,
  RADII,
  SEARCH_VARIANTS,
  SECTION_VARIANTS,
  SHADOWS,
  WIDTHS,
} from '@/core/help-design/model';
import { PRESETS } from '@/core/help-design/presets';
import { designSiteText } from '@/core/help-design/site-text';
import type { History } from '@/core/help-design/studio';
import { addBlock, choosePreset, commit, dropIndex, historyOf, moveBlock, presetBase, redo, removeBlock, sameDesign, setBlockText, setComponent, setPalette, undo, updateBlock } from '@/core/help-design/studio';
import { helpToc, parseHelp } from '@/core/help/content';
import type { HelpLanguage } from '@/core/help/model';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { useAllowed } from '@/features/access/components/access-provider';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import type { HelpCenterView } from '@/services/help/centers';
import type { DesignPreview, HelpStudioData } from '@/services/help/design';
import type { PublicHelpPage } from '@/services/help/public';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { ClaudeTextarea } from '@/shared/ui/claude-text';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { designHelpWithClaudeAction, resetHelpDesignAction, saveHelpDesignAction } from '../design-actions';
import { siteTranslator } from '../site-text';
import type { SiteLinks } from './help-site';
import { HelpFrame, HelpHome, HelpPageView } from './help-site';
import { MiniArt, Swatch } from './help-studio-art';

type Part = keyof Components;
type Selection = { kind: 'style' } | { kind: 'css' } | { kind: 'part'; part: Part } | { kind: 'block'; id: string };
type View = 'home' | 'article';
type PreviewMode = 'auto' | 'light' | 'dark';
type Width = 'desktop' | 'tablet' | 'mobile';

const PARTS: { part: Part; field: string; values: readonly string[] }[] = [
  { part: 'header', field: 'variant', values: HEADER_VARIANTS },
  { part: 'hero', field: 'variant', values: HERO_VARIANTS },
  { part: 'search', field: 'variant', values: SEARCH_VARIANTS },
  { part: 'sections', field: 'variant', values: SECTION_VARIANTS },
  { part: 'list', field: 'variant', values: LIST_VARIANTS },
  { part: 'article', field: 'layout', values: ARTICLE_LAYOUTS },
  { part: 'callout', field: 'variant', values: CALLOUT_VARIANTS },
  { part: 'button', field: 'variant', values: BUTTON_VARIANTS },
  { part: 'footer', field: 'variant', values: FOOTER_VARIANTS },
];

const PALETTE_KEYS: (keyof Palette)[] = ['accent', 'accentText', 'background', 'surface', 'text', 'muted', 'border', 'link', 'headerBackground', 'headerText', 'heroFrom', 'heroTo', 'heroText'];

const BLOCK_ICON: Record<BlockType, IconName> = { hero: 'star', search: 'search', sections: 'grid', popular: 'zap', recent: 'clock', faq: 'message', banner: 'bell', markdown: 'edit', links: 'link', contact: 'phone' };

const ARTICLE_PARTS: readonly Part[] = ['article', 'callout'];

const SAFE_ID = /^[a-z0-9-]+$/i;

function partValue(design: Design, part: Part, field: string): string {
  return (design.components[part] as Record<string, unknown>)[field] as string;
}

function blockName(block: Block, language: string, t: Translator): string {
  return ownText(block, 'title', language) || t(`help.studio.block.${block.type}` as MessageKey);
}

function sampleArticle(t: Translator, language: HelpLanguage): { page: PublicHelpPage; body: string } {
  const body = [
    t('help.studio.sample.intro'),
    `:::tip\n${t('help.studio.sample.tip')}\n:::`,
    `## ${t('help.studio.sample.heading')}`,
    `:::steps\n### ${t('help.studio.sample.step1')}\n${t('help.studio.sample.step1Body')}\n### ${t('help.studio.sample.step2')}\n${t('help.studio.sample.step2Body')}\n:::`,
    `:::warning\n${t('help.studio.sample.warning')}\n:::`,
  ].join('\n\n');
  return {
    page: { slug: 'sample', title: t('help.studio.sample.title'), summary: t('help.studio.sample.summary'), kind: 'guide', tags: [], sectionId: null, section: null, path: 'sample', publishedAt: Date.now(), language, languages: [language] },
    body,
  };
}

function useLeaveGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

function Themes({ draft, accent, onPick }: { draft: Design; accent: string | null; onPick: (id: string, keepBlocks: boolean) => void }) {
  const t = useTranslator();
  const [keep, setKeep] = useState(true);
  return (
    <details className="hs-group" open>
      <summary>
        <Icon name="palette" size={15} />
        {t('help.studio.themes')}
      </summary>
      <div className="hs-group-body">
        <div className="hs-themes">
          {PRESETS.map((preset) => (
            <button key={preset.id} type="button" className={cn('hs-theme', draft.preset === preset.id && 'is-on')} aria-pressed={draft.preset === preset.id} onClick={() => onPick(preset.id, keep)}>
              <Swatch design={presetBase(preset.id, accent)} />
              <span className="hs-theme-name">
                <span className="trunc">{t(`help.studio.preset.${preset.id}` as MessageKey)}</span>
                {preset.id === 'default' ? <span className="hs-theme-tag">{t('help.studio.defaultTheme')}</span> : null}
              </span>
            </button>
          ))}
        </div>
        <label className="check small">
          <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
          {t('help.studio.keepBlocks')}
        </label>
      </div>
    </details>
  );
}

function Parts({ draft, selection, onSelect, onChange }: { draft: Design; selection: Selection; onSelect: (part: Part) => void; onChange: (next: Design) => void }) {
  const t = useTranslator();
  return (
    <details className="hs-group" open>
      <summary>
        <Icon name="layers" size={15} />
        {t('help.studio.components')}
      </summary>
      <div className="hs-group-body hs-parts">
        {PARTS.map(({ part, field, values }) => {
          const current = partValue(draft, part, field);
          return (
            <div key={part} className={cn('hs-part', selection.kind === 'part' && selection.part === part && 'is-on')}>
              <button type="button" className="hs-part-head" onClick={() => onSelect(part)}>
                {t(`help.studio.part.${part}` as MessageKey)}
                <Icon name="settings" size={13} />
              </button>
              <div className="hs-variants" role="radiogroup" aria-label={t(`help.studio.part.${part}` as MessageKey)}>
                {values.map((value) => {
                  const label = t(`help.studio.variant.${part}.${value}` as MessageKey);
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={current === value}
                      className={cn('hs-variant', current === value && 'is-on')}
                      title={label}
                      onClick={() => {
                        onChange(setComponent(draft, part, { [field]: value } as Partial<Components[Part]>));
                        onSelect(part);
                      }}
                    >
                      <MiniArt part={part} value={value} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </details>
  );
}

function Blocks({ draft, language, selection, onSelect, onChange }: { draft: Design; language: string; selection: Selection; onSelect: (id: string) => void; onChange: (next: Design) => void }) {
  const t = useTranslator();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const blocks = draft.blocks;
  const move = (id: string, to: number) => onChange(moveBlock(draft, id, to));
  const drop = (event: DragEvent<HTMLLIElement>, id: string) => {
    event.preventDefault();
    const source = dragging ?? event.dataTransfer.getData('text/plain');
    const from = blocks.findIndex((block) => block.id === source);
    const target = blocks.findIndex((block) => block.id === id);
    if (from >= 0 && target >= 0 && over) move(source, dropIndex(from, target, over.after));
    setDragging(null);
    setOver(null);
  };
  const keys = (event: KeyboardEvent<HTMLButtonElement>, index: number, id: string) => {
    if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault();
      move(id, index - 1);
    } else if (event.key === 'ArrowDown' && index < blocks.length - 1) {
      event.preventDefault();
      move(id, index + 1);
    }
  };
  return (
    <details className="hs-group" open>
      <summary>
        <Icon name="columns" size={15} />
        {t('help.studio.blocks')}
        <span className="hs-count">{t('help.studio.blockCount', { shown: blocks.filter((block) => block.enabled).length, count: blocks.length })}</span>
      </summary>
      <div className="hs-group-body">
        {blocks.length ? (
          <ul className="hs-blocks" aria-label={t('help.studio.blocks')}>
            {blocks.map((block, index) => {
              const name = blockName(block, language, t);
              return (
                <li
                  key={block.id}
                  className={cn('hs-block', selection.kind === 'block' && selection.id === block.id && 'is-on', !block.enabled && 'is-off', dragging === block.id && 'is-dragging', over?.id === block.id && dragging !== block.id && (over.after ? 'is-after' : 'is-before'))}
                  draggable
                  onDragStart={(event) => {
                    setDragging(block.id);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', block.id);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    const box = event.currentTarget.getBoundingClientRect();
                    const after = event.clientY > box.top + box.height / 2;
                    if (over?.id !== block.id || over.after !== after) setOver({ id: block.id, after });
                  }}
                  onDragLeave={() => setOver((current) => (current?.id === block.id ? null : current))}
                  onDrop={(event) => drop(event, block.id)}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <button type="button" className="hs-grip hs-icon-btn" aria-label={t('help.studio.dragHint', { name })} title={t('help.studio.dragHint', { name })} onKeyDown={(event) => keys(event, index, block.id)}>
                    <Icon name="grip" size={14} />
                  </button>
                  <button type="button" className="hs-block-name" onClick={() => onSelect(block.id)}>
                    <Icon name={BLOCK_ICON[block.type]} size={14} />
                    <span>{name}</span>
                  </button>
                  <span className="hs-block-actions">
                    <button type="button" className="hs-icon-btn" onClick={() => onChange(updateBlock(draft, block.id, { enabled: !block.enabled }))} aria-label={block.enabled ? t('help.studio.hide', { name }) : t('help.studio.show', { name })} title={block.enabled ? t('help.studio.hide', { name }) : t('help.studio.show', { name })}>
                      <Icon name={block.enabled ? 'eye' : 'eyeOff'} size={14} />
                    </button>
                    <button type="button" className="hs-icon-btn" disabled={index === 0} onClick={() => move(block.id, index - 1)} aria-label={t('help.moveUp')} title={t('help.moveUp')}>
                      <Icon name="chevron" size={13} style={{ transform: 'rotate(-90deg)' }} />
                    </button>
                    <button type="button" className="hs-icon-btn" disabled={index === blocks.length - 1} onClick={() => move(block.id, index + 1)} aria-label={t('help.moveDown')} title={t('help.moveDown')}>
                      <Icon name="chevron" size={13} style={{ transform: 'rotate(90deg)' }} />
                    </button>
                    <button type="button" className="hs-icon-btn is-danger" onClick={() => onChange(removeBlock(draft, block.id))} aria-label={t('help.studio.remove', { name })} title={t('help.studio.remove', { name })}>
                      <Icon name="trash" size={13} />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="hs-empty">{t('help.studio.noBlocks')}</p>
        )}
        <details className="hs-add">
          <summary className="btn btn-sm">
            <Icon name="plus" size={14} />
            {t('help.studio.addBlock')}
          </summary>
          <div className="hs-add-menu">
            {BLOCK_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className="hs-add-item"
                disabled={blocks.length >= 30}
                onClick={(event) => {
                  const added = addBlock(draft, type);
                  onChange(added.design);
                  onSelect(added.id);
                  event.currentTarget.closest('details')?.removeAttribute('open');
                }}
              >
                <span className="row" style={{ gap: 6 }}>
                  <Icon name={BLOCK_ICON[type]} size={13} />
                  {t(`help.studio.block.${type}` as MessageKey)}
                </span>
                <small>{t(`help.studio.blockHint.${type}` as MessageKey)}</small>
              </button>
            ))}
          </div>
        </details>
        <span className="hint">{t('help.studio.blocksHint')}</span>
      </div>
    </details>
  );
}

function Check({ checked, label, onChange }: { checked: boolean; label: ReactNode; onChange: (value: boolean) => void }) {
  return (
    <label className="check small">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

function Field({ label, children, full, hint }: { label: ReactNode; children: ReactNode; full?: boolean; hint?: ReactNode }) {
  return (
    <div className={cn('field', full && 'full')}>
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function StyleInspector({ draft, change }: { draft: Design; change: (next: Design, mark?: string | null) => void }) {
  const t = useTranslator();
  const [palette, setPaletteMode] = useState<'light' | 'dark'>(draft.mode === 'dark' ? 'dark' : 'light');
  const colors = draft[palette];
  return (
    <>
      <Field label={t('help.studio.mode')} hint={t(`help.studio.modeHint.${draft.mode}` as MessageKey)}>
        <Segmented value={draft.mode} onChange={(mode) => change({ ...draft, mode })} options={MODES.map((value) => ({ value, label: t(`help.studio.modeName.${value}` as MessageKey) }))} />
      </Field>
      <div className="stack" style={{ gap: 8 }}>
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <h4 className="hs-section-title">{t('help.studio.palette')}</h4>
          <Segmented value={palette} onChange={setPaletteMode} options={[{ value: 'light', label: t('help.studio.modeName.light') }, { value: 'dark', label: t('help.studio.modeName.dark') }]} />
        </div>
        <div className="hs-colors">
          {PALETTE_KEYS.map((key) => {
            const label = t(`help.studio.color.${key}` as MessageKey);
            return (
              <label key={key} className="hs-color">
                <input type="color" value={colors[key]} aria-label={label} onChange={(event) => change(setPalette(draft, palette, key, event.target.value), `color:${palette}:${key}`)} />
                <span className="trunc">{label}</span>
                <input
                  className="input mono"
                  defaultValue={colors[key]}
                  key={`${palette}-${key}-${colors[key]}`}
                  maxLength={7}
                  aria-label={`${label} (hex)`}
                  onBlur={(event) => {
                    const value = event.target.value.trim().toLowerCase();
                    if (/^#[0-9a-f]{6}$/.test(value) && value !== colors[key]) change(setPalette(draft, palette, key, value));
                    else event.target.value = colors[key];
                  }}
                />
              </label>
            );
          })}
        </div>
      </div>
      <h4 className="hs-section-title">{t('help.studio.typography')}</h4>
      <div className="hs-fields">
        <Field label={t('help.studio.font')}>
          <SelectBox className="select" value={draft.font} onChange={(event) => change({ ...draft, font: event.target.value as Design['font'] })}>
            {FONTS.map((font) => (
              <option key={font} value={font}>
                {t(`help.studio.fontName.${font}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </Field>
        <Field label={t('help.studio.headingFont')}>
          <SelectBox className="select" value={draft.headingFont} onChange={(event) => change({ ...draft, headingFont: event.target.value as Design['font'] })}>
            {FONTS.map((font) => (
              <option key={font} value={font}>
                {t(`help.studio.fontName.${font}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </Field>
        <Field label={t('help.studio.scale', { value: Math.round(draft.scale * 100) })} full>
          <input type="range" min={0.85} max={1.25} step={0.05} value={draft.scale} onChange={(event) => change({ ...draft, scale: Number(event.target.value) }, 'scale')} />
        </Field>
      </div>
      <h4 className="hs-section-title">{t('help.studio.shape')}</h4>
      <div className="hs-fields">
        <Field label={t('help.studio.radius')}>
          <SelectBox className="select" value={draft.radius} onChange={(event) => change({ ...draft, radius: event.target.value as Design['radius'] })}>
            {RADII.map((value) => (
              <option key={value} value={value}>
                {t(`help.studio.radiusName.${value}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </Field>
        <Field label={t('help.studio.density')}>
          <SelectBox className="select" value={draft.density} onChange={(event) => change({ ...draft, density: event.target.value as Design['density'] })}>
            {DENSITIES.map((value) => (
              <option key={value} value={value}>
                {t(`help.studio.densityName.${value}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </Field>
        <Field label={t('help.studio.shadow')}>
          <SelectBox className="select" value={draft.shadow} onChange={(event) => change({ ...draft, shadow: event.target.value as Design['shadow'] })}>
            {SHADOWS.map((value) => (
              <option key={value} value={value}>
                {t(`help.studio.shadowName.${value}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </Field>
        <Field label={t('help.studio.width')}>
          <SelectBox className="select" value={draft.components.article.width} onChange={(event) => change(setComponent(draft, 'article', { width: event.target.value as Components['article']['width'] }))}>
            {WIDTHS.map((value) => (
              <option key={value} value={value}>
                {t(`help.studio.widthName.${value}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
        </Field>
      </div>
    </>
  );
}

function PartInspector({ part, draft, change }: { part: Part; draft: Design; change: (next: Design, mark?: string | null) => void }) {
  const t = useTranslator();
  const spec = PARTS.find((item) => item.part === part) ?? PARTS[0];
  const set = <K extends Part>(name: K, patch: Partial<Components[K]>, mark: string | null = null) => change(setComponent(draft, name, patch), mark);
  const parts = draft.components;
  return (
    <>
      <Field label={t('help.studio.variant')}>
        <SelectBox className="select" value={partValue(draft, part, spec.field)} onChange={(event) => set(part, { [spec.field]: event.target.value } as Partial<Components[Part]>)}>
          {spec.values.map((value) => (
            <option key={value} value={value}>
              {t(`help.studio.variant.${part}.${value}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
      </Field>
      {part === 'header' ? (
        <div className="hs-checks">
          <Check checked={parts.header.sticky} label={t('help.studio.option.sticky')} onChange={(sticky) => set('header', { sticky })} />
          <Check checked={parts.header.search} label={t('help.studio.option.headerSearch')} onChange={(search) => set('header', { search })} />
          <Check checked={parts.header.languages} label={t('help.studio.option.languages')} onChange={(languages) => set('header', { languages })} />
        </div>
      ) : null}
      {part === 'hero' ? (
        <>
          <Field label={t('help.studio.option.align')}>
            <Segmented value={parts.hero.align} onChange={(align) => set('hero', { align })} options={[{ value: 'left', label: t('help.studio.option.alignLeft') }, { value: 'center', label: t('help.studio.option.alignCenter') }]} />
          </Field>
          <Field label={t('help.studio.option.size')}>
            <Segmented value={parts.hero.size} onChange={(size) => set('hero', { size })} options={(['sm', 'md', 'lg'] as const).map((value) => ({ value, label: t(`help.studio.size.${value}` as MessageKey) }))} />
          </Field>
        </>
      ) : null}
      {part === 'search' ? (
        <Field label={t('help.studio.option.size')}>
          <Segmented value={parts.search.size} onChange={(size) => set('search', { size })} options={(['md', 'lg'] as const).map((value) => ({ value, label: t(`help.studio.size.${value}` as MessageKey) }))} />
        </Field>
      ) : null}
      {part === 'sections' ? (
        <>
          <Field label={t('help.studio.option.columns')}>
            <Segmented value={String(parts.sections.columns)} onChange={(value) => set('sections', { columns: Number(value) })} options={['1', '2', '3', '4'].map((value) => ({ value, label: value }))} />
          </Field>
          <div className="hs-checks">
            <Check checked={parts.sections.counts} label={t('help.studio.option.counts')} onChange={(counts) => set('sections', { counts })} />
            <Check checked={parts.sections.descriptions} label={t('help.studio.option.descriptions')} onChange={(descriptions) => set('sections', { descriptions })} />
          </div>
        </>
      ) : null}
      {part === 'list' ? <Check checked={parts.list.excerpts} label={t('help.studio.option.excerpts')} onChange={(excerpts) => set('list', { excerpts })} /> : null}
      {part === 'article' ? (
        <>
          <Field label={t('help.studio.width')}>
            <Segmented value={parts.article.width} onChange={(width) => set('article', { width })} options={WIDTHS.map((value) => ({ value, label: t(`help.studio.widthName.${value}` as MessageKey) }))} />
          </Field>
          <div className="hs-checks">
            <Check checked={parts.article.toc} label={t('help.studio.option.toc')} onChange={(toc) => set('article', { toc })} />
            <Check checked={parts.article.breadcrumbs} label={t('help.studio.option.breadcrumbs')} onChange={(breadcrumbs) => set('article', { breadcrumbs })} />
            <Check checked={parts.article.updated} label={t('help.studio.option.updated')} onChange={(updated) => set('article', { updated })} />
          </div>
        </>
      ) : null}
      {part === 'button' ? (
        <Field label={t('help.studio.option.shape')}>
          <Segmented value={parts.button.shape} onChange={(shape) => set('button', { shape })} options={BUTTON_SHAPES.map((value) => ({ value, label: t(`help.studio.shapeName.${value}` as MessageKey) }))} />
        </Field>
      ) : null}
      {part === 'footer' ? (
        <Field label={t('help.studio.option.footerText')} hint={t('help.studio.option.footerTextHint')}>
          <textarea className="textarea" rows={3} maxLength={400} value={parts.footer.text} onChange={(event) => set('footer', { text: event.target.value }, 'footer-text')} />
        </Field>
      ) : null}
      <span className="hint">{t(`help.studio.partHint.${part}` as MessageKey)}</span>
    </>
  );
}

function BlockInspector({ block, draft, languages, language, setLanguage, sections, change, onRemove }: { block: Block; draft: Design; languages: HelpLanguage[]; language: HelpLanguage; setLanguage: (code: HelpLanguage) => void; sections: { slug: string; title: string }[]; change: (next: Design, mark?: string | null) => void; onRemove: () => void }) {
  const t = useTranslator();
  const words = designSiteText(language);
  const update = (patch: Partial<Omit<Block, 'id' | 'type'>>, mark: string | null = null) => change(updateBlock(draft, block.id, patch), mark);
  const text = (field: 'title' | 'body', value: string) => change(updateBlock(draft, block.id, setBlockText(block, field, language, value)), `text:${block.id}:${field}:${language}`);
  const placeholder = block.type === 'popular' || block.type === 'recent' || block.type === 'faq' || block.type === 'links' ? words[block.type] : t('help.studio.titlePlaceholder');
  const dir = LANGUAGE_INFO[language].rtl ? 'rtl' : 'ltr';
  return (
    <>
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <span className="row" style={{ gap: 6 }}>
          <Icon name={BLOCK_ICON[block.type]} size={15} />
          <b>{t(`help.studio.block.${block.type}` as MessageKey)}</b>
        </span>
        <Check checked={block.enabled} label={t('help.studio.visible')} onChange={(enabled) => update({ enabled })} />
      </div>
      <span className="hint">{t(`help.studio.blockHint.${block.type}` as MessageKey)}</span>
      {languages.length > 1 ? (
        <div className="hs-lang-tabs" role="tablist" aria-label={t('help.studio.textLanguage')}>
          {languages.map((code) => (
            <button key={code} type="button" role="tab" aria-selected={code === language} className={cn('hs-lang-tab', code === language && 'is-on', (block.title[code] || block.body[code]) && 'has-text')} onClick={() => setLanguage(code)} lang={code}>
              {LANGUAGE_INFO[code].native}
            </button>
          ))}
        </div>
      ) : null}
      <Field label={t('help.studio.blockTitle')} hint={t('help.studio.blockTitleHint')}>
        <input className="input" lang={language} dir={dir} value={block.title[language] ?? ''} maxLength={200} placeholder={placeholder} onChange={(event) => text('title', event.target.value)} />
      </Field>
      {BODY_BLOCKS.includes(block.type) ? (
        <Field label={t('help.studio.blockBody')} hint={t(block.type === 'faq' ? 'help.studio.faqHint' : block.type === 'hero' || block.type === 'contact' ? 'help.studio.bodyDefaultHint' : 'help.studio.bodyHint')}>
          <textarea className="textarea" lang={language} dir={dir} rows={block.type === 'hero' || block.type === 'contact' ? 3 : 7} maxLength={4000} value={block.body[language] ?? ''} onChange={(event) => text('body', event.target.value)} />
        </Field>
      ) : null}
      {LIMIT_BLOCKS.includes(block.type) ? (
        <Field label={t(block.type === 'sections' ? 'help.studio.limitSections' : 'help.studio.limitPages')}>
          <input type="number" className="input" min={1} max={24} value={block.limit} onChange={(event) => update({ limit: Math.max(1, Math.min(24, Math.round(Number(event.target.value) || 1))) }, `limit:${block.id}`)} />
        </Field>
      ) : null}
      {SECTION_BLOCKS.includes(block.type) ? (
        <Field label={t('help.studio.onlySection')}>
          <SelectBox className="select" value={block.section ?? ''} onChange={(event) => update({ section: event.target.value || null })}>
            <option value="">{t('help.studio.allSections')}</option>
            {sections.map((section) => (
              <option key={section.slug} value={section.slug}>
                {section.title}
              </option>
            ))}
          </SelectBox>
        </Field>
      ) : null}
      {block.type === 'banner' ? (
        <Field label={t('help.studio.tone')}>
          <Segmented value={block.tone} onChange={(tone) => update({ tone })} options={(['info', 'ok', 'warn', 'accent'] as const).map((value) => ({ value, label: t(`help.studio.toneName.${value}` as MessageKey) }))} />
        </Field>
      ) : null}
      {LINK_BLOCKS.includes(block.type) ? (
        <Field label={t('help.studio.links')} hint={t(block.type === 'banner' ? 'help.studio.bannerLinkHint' : 'help.studio.linksHint')}>
          <div className="stack" style={{ gap: 6 }}>
            {block.links.slice(0, block.type === 'banner' ? 1 : 12).map((link, at) => (
              <div key={at} className="hs-link-row">
                <input
                  className="input"
                  lang={language}
                  dir={dir}
                  value={link.label[language] ?? ''}
                  maxLength={120}
                  placeholder={t('help.studio.linkLabel')}
                  aria-label={t('help.studio.linkLabel')}
                  onChange={(event) => update({ links: block.links.map((item, index) => (index === at ? { ...item, label: { ...item.label, [language]: event.target.value } } : item)) }, `link:${block.id}:${at}:label:${language}`)}
                />
                <input className="input mono" value={link.url} maxLength={500} placeholder="https://… / page-slug" aria-label={t('help.studio.linkUrl')} onChange={(event) => update({ links: block.links.map((item, index) => (index === at ? { ...item, url: event.target.value.trim() } : item)) }, `link:${block.id}:${at}:url`)} />
                <button type="button" className="hs-icon-btn is-danger" onClick={() => update({ links: block.links.filter((_, index) => index !== at) })} aria-label={t('help.studio.removeLink')} title={t('help.studio.removeLink')}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
            {block.links.length < (block.type === 'banner' ? 1 : 12) ? (
              <button type="button" className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => update({ links: [...block.links, { label: {}, url: '' }] })}>
                <Icon name="plus" size={13} />
                {t('help.studio.addLink')}
              </button>
            ) : null}
          </div>
        </Field>
      ) : null}
      <button type="button" className="btn btn-sm btn-danger" style={{ alignSelf: 'flex-start' }} onClick={onRemove}>
        <Icon name="trash" size={14} />
        {t('help.studio.removeBlock')}
      </button>
    </>
  );
}

function CssInspector({ draft, change }: { draft: Design; change: (next: Design, mark?: string | null) => void }) {
  const t = useTranslator();
  const raw = draft.customCss.trim();
  const cleaned = raw ? cleanCustomCss(raw) : '';
  return (
    <>
      <Field label={t('help.studio.customCss')} hint={t('help.studio.customCssHint')}>
        <textarea className="textarea hs-css" spellCheck={false} maxLength={CUSTOM_CSS_MAX} value={draft.customCss} placeholder=".hc-hero h1 { letter-spacing: -0.03em; }" onChange={(event) => change({ ...draft, customCss: event.target.value }, 'css')} />
      </Field>
      {raw && !cleaned ? <Notice tone="crit">{t('help.design.error.css')}</Notice> : raw && cleaned !== raw.replace(/\/\*[\s\S]*?\*\//g, '').trim() ? <Notice tone="warn">{t('help.studio.cssCleaned')}</Notice> : null}
    </>
  );
}

function ClaudePanel({ centerId, projectId, draft, onProposal, onClose }: { centerId: string; projectId: string; draft: Design; onProposal: (design: Design, summary: string) => void; onClose: () => void }) {
  const t = useTranslator();
  const [prompt, setPrompt] = useState('');
  const attachments = useAttachments('help', projectId);
  const [fromCurrent, setFromCurrent] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ask = () =>
    start(async () => {
      setError(null);
      const result = await designHelpWithClaudeAction(centerId, { prompt, current: fromCurrent ? draft : null, files: attachments.ids });
      if ('error' in result) setError(result.error);
      else onProposal(result.design, result.summary);
    });
  return (
    <Panel
      icon="assistant"
      title={t('help.studio.claude.title')}
      actions={
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label={t('common.close')}>
          <Icon name="x" size={14} />
        </button>
      }
    >
      <div className="hs-claude">
        <ClaudeTextarea className="textarea" rows={4} value={prompt} placeholder={t('help.studio.claude.placeholder')} aria-label={t('help.studio.claude.title')} onChange={(event) => setPrompt(event.target.value)} />
        <AttachField attachments={attachments} disabled={pending} hint={t('help.studio.claude.files')} />
        <Check checked={fromCurrent} label={t('help.studio.claude.fromCurrent')} onChange={setFromCurrent} />
        <div className="row wrap">
          <button type="button" className="btn btn-primary btn-sm" disabled={pending || attachments.busy || !prompt.trim()} onClick={ask}>
            <Icon name={pending ? 'refresh' : 'assistant'} size={14} className={pending ? 'spin' : undefined} />
            {pending ? t('help.studio.claude.working') : t('help.studio.claude.generate')}
          </button>
          <span className="hint">{t('help.studio.claude.hint')}</span>
        </div>
        {error ? <Notice tone="crit">{saidText(t, error)}</Notice> : null}
      </div>
    </Panel>
  );
}

function Canvas({ preview, design, view, mode, width, language, center, selected, onSelectBlock }: { preview: DesignPreview; design: Design; view: View; mode: PreviewMode; width: Width; language: HelpLanguage; center: HelpCenterView; selected: string | null; onSelectBlock: (id: string) => void }) {
  const t = useTranslator();
  const st = useMemo(() => siteTranslator(language), [language]);
  const help = useMemo(() => ({ ...preview.help, design }), [preview.help, design]);
  const links: SiteLinks = useMemo(() => ({ home: '#', search: '#', searchFor: () => '#', page: () => '#', section: () => '#', language: () => '#', sectionPages: center.routing.pageStyle === 'section' }), [center.routing.pageStyle]);
  const sample = useMemo(() => sampleArticle(t, language), [t, language]);
  const article = preview.article ?? { page: sample.page, body: sample.body, section: null, previous: null, next: null };
  const blocks = useMemo(() => parseHelp(article.body), [article.body]);
  const click = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const holder = target.closest('[id^="block-"]');
    const id = holder?.id.slice('block-'.length);
    if (id && design.blocks.some((block) => block.id === id)) onSelectBlock(id);
    if (target.closest('a')) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  return (
    <div className={cn('hs-frame', `is-${width}`)} onClickCapture={click} onSubmitCapture={(event) => event.preventDefault()}>
      {selected && SAFE_ID.test(selected) ? <style>{`.hs-frame #block-${selected} { outline: 2px dashed var(--accent); outline-offset: 4px; }`}</style> : null}
      <HelpFrame help={help} links={links} t={st} current={view === 'home' ? { kind: 'home' } : { kind: 'page', page: article.page.slug }} preview={{ mode: mode === 'auto' ? null : mode }}>
        {view === 'home' ? <HelpHome help={help} links={links} t={st} /> : <HelpPageView help={help} page={article.page} blocks={blocks} toc={helpToc(blocks)} section={article.section} previous={article.previous} next={article.next} links={links} t={st} />}
      </HelpFrame>
    </div>
  );
}

export function HelpStudio({ center, studio }: { center: HelpCenterView; studio: HelpStudioData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [saved, setSaved] = useState(studio.design);
  const [stored, setStored] = useState(studio.stored);
  const [history, setHistory] = useState<History<Design>>(() => historyOf(studio.design));
  const [selection, setSelection] = useState<Selection>({ kind: 'style' });
  const [view, setView] = useState<View>('home');
  const [mode, setMode] = useState<PreviewMode>('auto');
  const [width, setWidth] = useState<Width>('desktop');
  const languages = useMemo(() => [center.language, ...center.languages], [center.language, center.languages]);
  const [language, setLanguage] = useState<HelpLanguage>(center.language);
  const [proposal, setProposal] = useState<{ design: Design; summary: string } | null>(null);
  const [claude, setClaude] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const draft = history.present;
  const dirty = !sameDesign(draft, saved);
  useLeaveGuard(dirty);
  const change = (next: Design, mark: string | null = null) => {
    setMessage(null);
    setHistory((current) => commit(current, next, mark));
  };
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      event.preventDefault();
      setHistory((current) => (event.shiftKey ? redo(current) : undo(current)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const preview = studio.previews[language] ?? studio.previews[center.language];
  const selectPart = (part: Part) => {
    setSelection({ kind: 'part', part });
    setView(ARTICLE_PARTS.includes(part) ? 'article' : 'home');
  };
  const selectBlock = (id: string) => {
    setSelection({ kind: 'block', id });
    setView('home');
  };
  const save = () =>
    start(async () => {
      const result = await saveHelpDesignAction(center.id, draft);
      if ('error' in result) {
        setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
        return;
      }
      setSaved(result.design);
      setStored(true);
      setHistory((current) => ({ ...current, present: result.design, mark: null }));
      setMessage({ tone: 'ok', text: t('help.studio.saved') });
      router.refresh();
    });
  const block = selection.kind === 'block' ? draft.blocks.find((item) => item.id === selection.id) : undefined;
  const inspectorTitle = selection.kind === 'part' ? t(`help.studio.part.${selection.part}` as MessageKey) : selection.kind === 'block' && block ? blockName(block, language, t) : selection.kind === 'css' ? t('help.studio.customCss') : t('help.studio.style');
  return (
    <div className="hs-studio">
      <div className="hs-bar">
        <div className="hs-bar-group">
          <b>{t('help.studio.title')}</b>
          {dirty ? <Chip tone="warn">{t('help.studio.unsaved')}</Chip> : <Chip tone="ok">{stored ? t('help.studio.savedState') : t('help.studio.defaultState')}</Chip>}
          <Chip tone="muted">{t(`help.studio.preset.${draft.preset}` as MessageKey)}</Chip>
        </div>
        <div className="hs-bar-group">
          <button type="button" className="btn btn-sm btn-ghost" disabled={!history.past.length} onClick={() => setHistory(undo)} aria-label={t('help.studio.undo')} title={t('help.studio.undo')}>
            <Icon name="refresh" size={14} style={{ transform: 'scaleX(-1)' }} />
            {t('help.studio.undo')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={!history.future.length} onClick={() => setHistory(redo)} aria-label={t('help.studio.redo')} title={t('help.studio.redo')}>
            <Icon name="refresh" size={14} />
            {t('help.studio.redo')}
          </button>
          {allowed('help.claude') ? (
            <button type="button" className={cn('btn btn-sm', claude && 'is-shared')} onClick={() => setClaude((open) => !open)} aria-pressed={claude}>
              <Icon name="assistant" size={14} />
              {t('help.studio.claude.open')}
            </button>
          ) : null}
          <ConfirmButton
            label={t('help.studio.reset')}
            title={t('help.studio.resetTitle')}
            body={t('help.studio.resetBody')}
            confirmLabel={t('help.studio.resetConfirm')}
            icon="refresh"
            variant="ghost"
            small
            onConfirm={async () => {
              const result = await resetHelpDesignAction(center.id);
              if ('error' in result) {
                setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
                return;
              }
              setSaved(result.design);
              setStored(false);
              setHistory(historyOf(result.design));
              setProposal(null);
              setMessage({ tone: 'ok', text: t('help.studio.resetDone') });
              router.refresh();
            }}
          />
          <button type="button" className="btn btn-sm" disabled={!dirty || pending} onClick={() => change(saved)}>
            <Icon name="x" size={14} />
            {t('help.studio.discard')}
          </button>
          <button type="button" className="btn btn-sm btn-primary" disabled={!dirty || pending} onClick={save}>
            <Icon name={pending ? 'refresh' : 'check'} size={14} className={pending ? 'spin' : undefined} />
            {t('common.save')}
          </button>
        </div>
      </div>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      <div className="hs-grid">
        <div className="hs-pane hs-side">
          <Themes draft={draft} accent={center.accent} onPick={(id, keep) => change(choosePreset(draft, id, center.accent, keep))} />
          <Parts draft={draft} selection={selection} onSelect={selectPart} onChange={change} />
          <Blocks draft={draft} language={language} selection={selection} onSelect={selectBlock} onChange={change} />
        </div>
        <div className="hs-pane">
          {claude ? (
            <ClaudePanel
              centerId={center.id}
              projectId={center.projectId}
              draft={draft}
              onClose={() => setClaude(false)}
              onProposal={(design, summary) => {
                setProposal({ design, summary });
                setView('home');
              }}
            />
          ) : null}
          {proposal ? (
            <div className="hs-proposal" role="status">
              <Icon name="assistant" size={16} />
              <div className="grow">
                <b>{t('help.studio.claude.proposal')}</b>
                {proposal.summary ? <div className="small muted"><InlineMarkdown text={proposal.summary} /></div> : null}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  change(proposal.design);
                  setProposal(null);
                }}
              >
                <Icon name="check" size={14} />
                {t('help.studio.claude.apply')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setProposal(null)}>
                <Icon name="x" size={14} />
                {t('help.studio.claude.discard')}
              </button>
            </div>
          ) : null}
          <div className="hs-canvas-bar">
            <Segmented<View> value={view} onChange={setView} options={[{ value: 'home', label: t('help.studio.view.home') }, { value: 'article', label: t('help.studio.view.article') }]} />
            <div className="row wrap" style={{ gap: 6 }}>
              <Segmented<PreviewMode> value={mode} onChange={setMode} options={(['auto', 'light', 'dark'] as const).map((value) => ({ value, label: t(`help.studio.previewMode.${value}` as MessageKey) }))} />
              <Segmented<Width> value={width} onChange={setWidth} options={(['desktop', 'tablet', 'mobile'] as const).map((value) => ({ value, label: t(`help.studio.device.${value}` as MessageKey) }))} />
              {languages.length > 1 ? (
                <SelectBox className="select select-sm" value={language} aria-label={t('help.studio.textLanguage')} onChange={(event) => setLanguage(event.target.value as HelpLanguage)}>
                  {languages.map((code) => (
                    <option key={code} value={code}>
                      {LANGUAGE_INFO[code].native}
                    </option>
                  ))}
                </SelectBox>
              ) : null}
            </div>
          </div>
          <div className="hs-stage">
            {preview ? (
              <Canvas preview={preview} design={proposal?.design ?? draft} view={view} mode={mode} width={width} language={language} center={center} selected={selection.kind === 'block' ? selection.id : null} onSelectBlock={selectBlock} />
            ) : (
              <p className="hs-empty">{t('help.studio.noPreview')}</p>
            )}
          </div>
          <span className="hint">{t('help.studio.previewHint')}</span>
        </div>
        <Panel
          className="hs-inspector hs-side"
          icon={selection.kind === 'block' ? 'columns' : selection.kind === 'part' ? 'layers' : selection.kind === 'css' ? 'code' : 'palette'}
          title={<span className="trunc">{inspectorTitle}</span>}
          actions={
            <>
              <button type="button" className={cn('btn btn-sm btn-ghost', selection.kind === 'style' && 'is-shared')} onClick={() => setSelection({ kind: 'style' })} title={t('help.studio.style')} aria-label={t('help.studio.style')}>
                <Icon name="palette" size={14} />
              </button>
              <button type="button" className={cn('btn btn-sm btn-ghost', selection.kind === 'css' && 'is-shared')} onClick={() => setSelection({ kind: 'css' })} title={t('help.studio.customCss')} aria-label={t('help.studio.customCss')}>
                <Icon name="code" size={14} />
              </button>
            </>
          }
        >
          {selection.kind === 'style' ? <StyleInspector key={draft.mode} draft={draft} change={change} /> : null}
          {selection.kind === 'css' ? <CssInspector draft={draft} change={change} /> : null}
          {selection.kind === 'part' ? <PartInspector part={selection.part} draft={draft} change={change} /> : null}
          {selection.kind === 'block' ? (
            block ? (
              <BlockInspector
                block={block}
                draft={draft}
                languages={languages}
                language={language}
                setLanguage={setLanguage}
                sections={center.sections.map((section) => ({ slug: section.slug, title: section.title }))}
                change={change}
                onRemove={() => {
                  change(removeBlock(draft, block.id));
                  setSelection({ kind: 'style' });
                }}
              />
            ) : (
              <p className="hs-empty">{t('help.studio.noSelection')}</p>
            )
          ) : null}
        </Panel>
      </div>
    </div>
  );
}
