'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { HelpLanguage } from '@/core/help/model';
import { HELP_LANGUAGES, MAX_CENTERS, helpSlug } from '@/core/help/model';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { HelpCenterSummary } from '@/services/help/centers';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { createHelpCenterAction, deleteHelpCenterAction, duplicateHelpCenterAction, moveHelpCenterAction } from '../actions';
import { centerPath } from '../tabs';
import { HelpBlueprintPanel } from './help-blueprint';

export interface HelpCentersData {
  project: { id: string; slug: string; name: string };
  centers: HelpCenterSummary[];
}

function slugFor(project: string, taken: readonly string[], title: string): string {
  const base = helpSlug(`${project}-${title}`).slice(0, 56) || project;
  if (!taken.includes(base)) return base;
  for (let index = 2; index < 100; index += 1) if (!taken.includes(`${base}-${index}`)) return `${base}-${index}`;
  return base;
}

function NewCenter({ data, onClose }: { data: HelpCentersData; onClose: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [mode, setMode] = useState<'blank' | 'claude'>('blank');
  const first = !data.centers.length;
  const [title, setTitle] = useState(first ? t('help.setup.defaultTitle', { project: data.project.name }) : '');
  const [slug, setSlug] = useState(first ? data.project.slug : '');
  const [slugTouched, setSlugTouched] = useState(first);
  const [purpose, setPurpose] = useState('');
  const [language, setLanguage] = useState<HelpLanguage>('tr');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const taken = data.centers.map((center) => center.slug);
  const create = () =>
    start(async () => {
      const result = await createHelpCenterAction(data.project.id, { title, slug: slug || slugFor(data.project.slug, taken, title), purpose, language, enabled: false });
      if ('error' in result) setError(result.error);
      else router.push(centerPath(data.project.slug, result.id));
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('help.centers.new')}
      size={mode === 'claude' ? 'xl' : 'md'}
      footer={
        mode === 'blank' ? (
          <>
            <button type="button" className="btn" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending || title.trim().length < 2} onClick={create}>
              <Icon name={pending ? 'refresh' : 'plus'} size={16} className={pending ? 'spin' : undefined} />
              {t('help.setup.create')}
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
        )
      }
    >
      <div className="stack">
        {allowed('help.claude') ? (
          <Segmented<'blank' | 'claude'>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'blank', label: t('help.centers.blank') },
              { value: 'claude', label: t('help.centers.withClaude') },
            ]}
          />
        ) : null}
        {mode === 'blank' ? (
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="help-new-title">{t('help.field.title')}</label>
              <input
                id="help-new-title"
                className="input"
                value={title}
                maxLength={120}
                autoFocus
                onChange={(event) => {
                  setTitle(event.target.value);
                  if (!slugTouched) setSlug(slugFor(data.project.slug, taken, event.target.value));
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="help-new-slug">{t('help.field.slug')}</label>
              <div className="input-group">
                <span className="input-prefix small faint">/help/</span>
                <input
                  id="help-new-slug"
                  className="input"
                  value={slug}
                  maxLength={64}
                  onChange={(event) => {
                    setSlugTouched(true);
                    setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'));
                  }}
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="help-new-language">{t('help.field.language')}</label>
              <SelectBox id="help-new-language" className="select" value={language} onChange={(event) => setLanguage(event.target.value as HelpLanguage)}>
                {HELP_LANGUAGES.map((code) => (
                  <option key={code} value={code}>
                    {LANGUAGE_INFO[code].native}
                  </option>
                ))}
              </SelectBox>
              <span className="hint">{t('help.setup.languageHint')}</span>
            </div>
            <div className="field full">
              <label htmlFor="help-new-purpose">{t('help.field.purpose')}</label>
              <textarea id="help-new-purpose" className="textarea" rows={2} maxLength={600} value={purpose} placeholder={t('help.field.purposePlaceholder')} onChange={(event) => setPurpose(event.target.value)} />
              <span className="hint">{t('help.field.purposeHint')}</span>
            </div>
          </div>
        ) : (
          <HelpBlueprintPanel projectId={data.project.id} center={null} onApplied={(result) => router.push(centerPath(data.project.slug, result.id))} />
        )}
        {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
      </div>
    </Modal>
  );
}

function DuplicateCenter({ data, center, onClose }: { data: HelpCentersData; center: HelpCenterSummary; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [title, setTitle] = useState(t('help.centers.copyTitle', { title: center.title }).slice(0, 120));
  const taken = data.centers.map((item) => item.slug);
  const [slug, setSlug] = useState(() => slugFor(center.slug, taken, 'copy'));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('help.centers.duplicateTitle', { title: center.title })}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || title.trim().length < 2}
            onClick={() =>
              start(async () => {
                const result = await duplicateHelpCenterAction(center.id, { title, slug });
                if ('error' in result) setError(result.error);
                else router.push(centerPath(data.project.slug, result.id));
              })
            }
          >
            <Icon name={pending ? 'refresh' : 'copy'} size={16} className={pending ? 'spin' : undefined} />
            {t('help.centers.duplicate')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('help.centers.duplicateLede')}</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="help-copy-title">{t('help.field.title')}</label>
            <input id="help-copy-title" className="input" value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="help-copy-slug">{t('help.field.slug')}</label>
            <div className="input-group">
              <span className="input-prefix small faint">/help/</span>
              <input id="help-copy-slug" className="input" value={slug} maxLength={64} onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
            </div>
          </div>
        </div>
        {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
      </div>
    </Modal>
  );
}

function CenterCard({ data, center, index, onDuplicate }: { data: HelpCentersData; center: HelpCenterSummary; index: number; onDuplicate: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  const move = (direction: -1 | 1) =>
    start(async () => {
      await moveHelpCenterAction(center.id, direction);
      router.refresh();
    });
  const href = centerPath(data.project.slug, center.id);
  return (
    <article className="hc-center-card">
      <header className="row wrap">
        <Link href={href} className="hc-center-title grow">
          <Icon name="book" size={16} />
          <b>{center.title}</b>
        </Link>
        <Chip tone={center.enabled ? 'ok' : 'muted'}>{center.enabled ? t('help.public') : t('help.private')}</Chip>
      </header>
      {center.purpose ? <p className="small muted hc-center-purpose">{center.purpose}</p> : center.description ? <p className="small muted hc-center-purpose">{center.description}</p> : null}
      <dl className="hc-center-facts small">
        <div>
          <dt>{t('help.centers.languages')}</dt>
          <dd>
            {[center.language, ...center.languages].map((code) => (
              <span key={code} className="hc-center-lang" lang={code} title={LANGUAGE_INFO[code].native}>
                {code.toUpperCase()}
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt>{t('help.centers.pages')}</dt>
          <dd>{t('help.centers.pageCounts', { pages: center.pages, live: center.live, sections: center.sections })}</dd>
        </div>
        <div>
          <dt>{t('help.centers.domains')}</dt>
          <dd>
            {center.domains.length ? (
              center.domains.map((domain) => (
                <span key={domain.id} className="hc-center-domain">
                  <code className="xs">{domain.host}</code>
                  {domain.verifiedAt === null ? <Chip tone="warn">{t('help.domain.unverified')}</Chip> : null}
                </span>
              ))
            ) : (
              <code className="xs faint">/help/{center.slug}</code>
            )}
          </dd>
        </div>
      </dl>
      <footer className="row wrap">
        <Link href={href} className="btn btn-sm btn-primary">
          <Icon name="edit" size={14} />
          {t('help.centers.open')}
        </Link>
        {center.enabled && center.url ? (
          <a href={center.url} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
            <Icon name="external" size={14} />
            {t('help.openSite')}
          </a>
        ) : null}
        <span className="grow" />
        {allowed('help.centers') ? (
          <>
            <button type="button" className="btn btn-sm btn-ghost" disabled={pending || index === 0} onClick={() => move(-1)} aria-label={t('help.moveUp')} title={t('help.moveUp')}>
              <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={pending || index === data.centers.length - 1} onClick={() => move(1)} aria-label={t('help.moveDown')} title={t('help.moveDown')}>
              <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} />
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={data.centers.length >= MAX_CENTERS} onClick={onDuplicate} aria-label={t('help.centers.duplicate')} title={t('help.centers.duplicate')}>
              <Icon name="copy" size={14} />
            </button>
            <ConfirmButton
              label={<Icon name="trash" size={14} />}
              title={t('help.deleteTitleNamed', { title: center.title })}
              body={t('help.deleteBody', { pages: center.pages })}
              confirmLabel={t('help.deleteConfirm')}
              variant="ghost"
              small
              onConfirm={async () => {
                await deleteHelpCenterAction(center.id);
                router.refresh();
              }}
            />
          </>
        ) : null}
      </footer>
    </article>
  );
}

export function HelpCenters({ data }: { data: HelpCentersData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [creating, setCreating] = useState(false);
  const [copying, setCopying] = useState<HelpCenterSummary | null>(null);
  const full = data.centers.length >= MAX_CENTERS;
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.section.respond')}
        title={t('help.title')}
        lede={t('help.centers.lede')}
        actions={
          allowed('help.centers') && data.centers.length ? (
            <button type="button" className="btn btn-primary" disabled={full} onClick={() => setCreating(true)} title={full ? t('help.error.tooManyCenters') : undefined}>
              <Icon name="plus" size={16} />
              {t('help.centers.new')}
            </button>
          ) : undefined
        }
      />
      {!data.centers.length ? (
        <Panel>
          <Empty
            title={t('help.setup.title')}
            body={allowed('help.centers') ? t('help.setup.lede') : t('help.setup.askAdmin')}
            action={
              allowed('help.centers') ? (
                <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                  <Icon name="plus" size={16} />
                  {t('help.centers.new')}
                </button>
              ) : undefined
            }
          />
        </Panel>
      ) : (
        <div className="hc-center-grid">
          {data.centers.map((center, index) => (
            <CenterCard key={center.id} data={data} center={center} index={index} onDuplicate={() => setCopying(center)} />
          ))}
        </div>
      )}
      {creating ? <NewCenter data={data} onClose={() => setCreating(false)} /> : null}
      {copying ? <DuplicateCenter data={data} center={copying} onClose={() => setCopying(null)} /> : null}
    </div>
  );
}
