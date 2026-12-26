'use client';

import { useId, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Area, ClaimOverrides, Claims } from '@/core/auth/claims';
import { AREA_GROUPS, CONSOLE_AREAS, allows, levelAtLeast, permits, shutBy, switchedOn } from '@/core/auth/claims';
import { areaDiffers, featureAllowed, featureDiffers, levelAllowed, resetArea, withFeature } from '@/core/auth/drafts';
import type { Feature } from '@/core/auth/features';
import { FEATURES, depthOf, featuresOf, parentOf } from '@/core/auth/features';
import { LevelChip, LevelSteps } from '@/features/settings/components/level-steps';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';
import { foldText } from '@/shared/ui/select-box';

export interface ClaimTreeProps {
  claims: Claims;
  base: Claims;
  own: Claims;
  baselines: readonly Claims[];
  areas?: readonly Area[];
  limits?: ClaimOverrides;
  disabled?: boolean;
  onChange: (next: Claims) => void;
}

export function ClaimSwitch({ on, label, disabled, title, onChange }: { on: boolean; label: string; disabled?: boolean; title?: string; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={title} disabled={disabled} className="claim-switch" onClick={() => onChange(!on)}>
      <span aria-hidden="true" />
    </button>
  );
}

function FeatureRow({ feature, tree }: { feature: Feature; tree: ClaimTreeProps }) {
  const t = useTranslator();
  const { claims, base, own, baselines, limits, disabled, onChange } = tree;
  const name = t(`claims.feature.${feature}`);
  const above = parentOf(feature);
  const areaOpen = permits({ claims }, feature.slice(0, feature.indexOf('.')) as Area, 'view');
  const parentOpen = areaOpen && (!above || allows({ claims }, above));
  const on = parentOpen && switchedOn(claims, feature);
  const differs = featureDiffers(claims, base, feature);
  const limited = Boolean(limits && shutBy(limits, feature));
  const locked = !on && !featureAllowed(feature, own, baselines);
  const why = !areaOpen ? t('claims.tree.areaShut') : !parentOpen && above ? t('claims.tree.parentShut', { parent: t(`claims.feature.${above}`) }) : locked ? t('people.level.locked') : undefined;
  return (
    <li className={cn('claim-feature', !on && 'is-shut', differs && (on ? 'is-raised' : 'is-lowered'))} style={{ '--depth': depthOf(feature) - 1 } as CSSProperties}>
      <div className="claim-feature-text">
        <span className="claim-feature-name">{name}</span>
        <HelpTip icon="help" label={t('claims.tree.help', { name })}>
          {t(`claims.featureHint.${feature}`)}
        </HelpTip>
        {limited ? <Chip tone="warn">{t('claims.tree.limited')}</Chip> : null}
        {differs ? (
          <button type="button" className="link-btn xs" disabled={disabled} onClick={() => onChange(withFeature(claims, base, feature, !on))}>
            {t('people.reset')}
          </button>
        ) : null}
      </div>
      <span className="claim-feature-level" title={t('claims.tree.fromHint', { level: t(`claims.level.${FEATURES[feature]}`) })}>
        <LevelChip level={FEATURES[feature]} />
      </span>
      <ClaimSwitch on={on} label={name} title={why} disabled={disabled || !parentOpen || locked} onChange={(open) => onChange(withFeature(claims, base, feature, open))} />
    </li>
  );
}

function AreaRow({ area, tree, open, features, onToggle }: { area: Area; tree: ClaimTreeProps; open: boolean; features: readonly Feature[]; onToggle: () => void }) {
  const t = useTranslator();
  const id = useId();
  const { claims, base, own, baselines, limits, disabled, onChange } = tree;
  const all = featuresOf(area);
  const active = all.filter((feature) => allows({ claims }, feature)).length;
  const differs = areaDiffers(claims, base, area);
  const levelDiffers = claims[area] !== base[area];
  const raised = levelDiffers && levelAtLeast(claims[area], base[area]);
  const name = t(`claims.area.${area}`);
  const limit = limits?.[area];
  return (
    <div className={cn('claim-area', open && 'is-open', levelDiffers ? (raised ? 'is-raised' : 'is-lowered') : differs > 0 && 'is-changed')}>
      <div className="perm-row">
        <div className="claim-area-text">
          <button type="button" className="claim-toggle" aria-expanded={open} aria-controls={id} aria-label={open ? t('claims.tree.collapse', { area: name }) : t('claims.tree.expand', { area: name })} onClick={onToggle}>
            <Icon name="chevron" size={14} />
          </button>
          <div className="perm-text">
            <div className="perm-name">
              <button type="button" className="claim-area-name" onClick={onToggle} tabIndex={-1}>
                {name}
              </button>
              <HelpTip icon="help" label={t('claims.tree.help', { name })}>
                {t(`claims.area.${area}Hint`)}
              </HelpTip>
              {CONSOLE_AREAS.includes(area) ? <span className="xs faint">{t('claims.consoleWide')}</span> : null}
              {limit !== undefined ? <Chip tone="warn">{t('claims.tree.limitedTo', { level: t(`claims.level.${limit}`) })}</Chip> : null}
            </div>
            <div className="claim-area-sub">
              <span className="xs muted">{t('claims.tree.open', { open: active, total: all.length })}</span>
              {differs ? (
                <span className="perm-flag">
                  {levelDiffers ? (raised ? t('people.raised') : t('people.lowered')) : t('claims.user.overrides', { count: differs })}
                  {disabled ? null : (
                    <button type="button" className="link-btn" onClick={() => onChange(resetArea(claims, base, area))}>
                      {t('people.reset')}
                    </button>
                  )}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <LevelSteps value={claims[area]} base={base[area]} label={name} disabled={disabled} locked={(level) => !levelAllowed(level, area, own, baselines)} onChange={(level) => onChange({ ...claims, [area]: level })} />
      </div>
      {open ? (
        <ul className="claim-features" id={id}>
          {features.map((feature) => (
            <FeatureRow key={feature} feature={feature} tree={tree} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ClaimTree(props: ClaimTreeProps) {
  const t = useTranslator();
  const { claims, base, areas, disabled, onChange } = props;
  const [opened, setOpened] = useState<ReadonlySet<Area>>(new Set());
  const [query, setQuery] = useState('');
  const [changed, setChanged] = useState(false);
  const groups = useMemo(() => AREA_GROUPS.map((group) => ({ id: group.id, areas: (group.areas as readonly Area[]).filter((area) => !areas || areas.includes(area)) })).filter((group) => group.areas.length), [areas]);
  const shown = groups.flatMap((group) => group.areas);
  const words = foldText(query.trim()).split(/\s+/).filter(Boolean);
  const matches = (text: string) => {
    const folded = foldText(text);
    return words.every((word) => folded.includes(word));
  };
  const found = (area: Area): readonly Feature[] | null => {
    const all = featuresOf(area).filter((feature) => !changed || featureDiffers(claims, base, feature));
    if (changed && !all.length && claims[area] === base[area]) return null;
    if (!words.length) return all;
    const areaText = `${t(`claims.area.${area}`)} ${t(`claims.area.${area}Hint`)}`;
    const hits = all.filter((feature) => matches(`${t(`claims.area.${area}`)} ${t(`claims.feature.${feature}`)} ${t(`claims.featureHint.${feature}`)}`));
    return hits.length ? hits : matches(areaText) ? all : null;
  };
  const narrowed = words.length > 0 || changed;
  const visible = groups.map((group) => ({ ...group, rows: group.areas.flatMap((area) => { const features = found(area); return features ? [{ area, features }] : []; }) })).filter((group) => group.rows.length);
  const allOpen = shown.every((area) => opened.has(area));
  const toggle = (area: Area) =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(area)) next.add(area);
      return next;
    });
  return (
    <div className="claim-tree">
      <div className="claim-tools">
        <label className="people-search">
          <Icon name="search" size={15} />
          <span className="sr-only">{t('claims.tree.search')}</span>
          <input type="search" value={query} placeholder={t('claims.tree.search')} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <button type="button" className={cn('filter-chip', changed && 'is-on')} aria-pressed={changed} onClick={() => setChanged((value) => !value)}>
          {t('claims.tree.onlyChanged')}
        </button>
        <button type="button" className="link-btn" disabled={narrowed} onClick={() => setOpened(new Set(allOpen ? [] : shown))}>
          {allOpen ? t('claims.tree.collapseAll') : t('claims.tree.expandAll')}
        </button>
      </div>
      {visible.map((group) => {
        const differing = group.areas.filter((area) => areaDiffers(claims, base, area));
        return (
          <div key={group.id} className="perm-group" role="group" aria-label={t(`claims.group.${group.id}`)}>
            <div className="perm-group-head">
              <span className="eyebrow">{t(`claims.group.${group.id}`)}</span>
              {differing.length ? <Chip tone="accent">{t('claims.user.overrides', { count: differing.reduce((sum, area) => sum + areaDiffers(claims, base, area), 0) })}</Chip> : null}
              {differing.length && !disabled ? (
                <button type="button" className="link-btn" onClick={() => onChange(differing.reduce((next, area) => resetArea(next, base, area), claims))}>
                  {t('people.resetGroup')}
                </button>
              ) : null}
            </div>
            {group.rows.map(({ area, features }) => (
              <AreaRow key={area} area={area} tree={props} features={features} open={narrowed ? features.length > 0 : opened.has(area)} onToggle={() => toggle(area)} />
            ))}
          </div>
        );
      })}
      {visible.length ? null : <p className="small muted">{t('claims.tree.none')}</p>}
      <p className="xs muted">{t('people.areas.legend')}</p>
    </div>
  );
}
