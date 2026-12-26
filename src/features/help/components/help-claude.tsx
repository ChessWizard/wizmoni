'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { parseHelp } from '@/core/help/content';
import { KIND_ICON } from '@/core/help/model';
import type { PlannedSection } from '@/core/help/plan';
import { useAllowed } from '@/features/access/components/access-provider';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import type { HelpCenterView } from '@/services/help/centers';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { applyHelpPlanAction, planHelpAction } from '../actions';
import { centerPath } from '../tabs';
import { HelpBlueprintPanel } from './help-blueprint';
import { HelpArticle } from './help-content';

const MAX_PROMPT = 4000;
const MAX_REFERENCE = 60_000;

function Draft({ body }: { body: string }) {
  const t = useTranslator();
  const blocks = useMemo(() => parseHelp(body), [body]);
  return (
    <div className="hc-preview is-small">
      <HelpArticle blocks={blocks} t={t} links={{ page: () => null }} />
    </div>
  );
}

export function HelpClaude({ project, center }: { project: { id: string; slug: string }; center: HelpCenterView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [mode, setMode] = useState<'pages' | 'setup'>('pages');
  const [done, setDone] = useState<string | null>(null);
  if (!allowed('help.centers') || !allowed('help.claude')) return <HelpPlanner project={project} center={center} />;
  return (
    <div className="stack">
      <Segmented<'pages' | 'setup'>
        value={mode}
        onChange={(value) => {
          setMode(value);
          setDone(null);
        }}
        options={[
          { value: 'pages', label: t('help.claude.modePages') },
          { value: 'setup', label: t('help.claude.modeSetup') },
        ]}
      />
      {done ? <Notice tone="ok">{done}</Notice> : null}
      {mode === 'pages' ? (
        <HelpPlanner project={project} center={center} />
      ) : (
        <HelpBlueprintPanel
          projectId={project.id}
          center={{ id: center.id, title: center.title, slug: center.slug, purpose: center.purpose, description: center.description, language: center.language, languages: center.languages }}
          onApplied={(result) => {
            setDone([t('help.blueprint.applied', { pages: result.pages, domains: result.domains }), result.skipped.length ? t('help.blueprint.skipped', { hosts: result.skipped.join(', ') }) : ''].filter(Boolean).join(' '));
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function HelpPlanner({ project, center }: { project: { id: string; slug: string }; center: HelpCenterView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [prompt, setPrompt] = useState('');
  const [reference, setReference] = useState('');
  const attachments = useAttachments('help', project.id);
  const [plan, setPlan] = useState<{ sections: PlannedSection[]; summary: string } | null>(null);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ sections: number; pages: number } | null>(null);
  const [planning, startPlan] = useTransition();
  const [applying, startApply] = useTransition();
  const chosen = plan ? plan.sections.map((section) => ({ ...section, pages: section.pages.filter((page) => !skipped.has(page.slug)) })).filter((section) => section.pages.length) : [];
  const count = chosen.reduce((sum, section) => sum + section.pages.length, 0);
  const existing = new Set(center.sections.map((section) => section.slug));

  const run = () =>
    startPlan(async () => {
      setError(null);
      setAdded(null);
      const result = await planHelpAction(center.id, { prompt, reference, files: attachments.ids });
      if ('error' in result) {
        setError(result.error);
        setPlan(null);
      } else {
        setPlan({ sections: result.sections, summary: result.summary });
        setSkipped(new Set());
      }
    });

  const apply = () =>
    startApply(async () => {
      setError(null);
      const result = await applyHelpPlanAction(
        center.id,
        chosen.map((section) => ({ title: section.title, slug: section.slug, description: section.description, icon: section.icon, pages: section.pages.map((page) => ({ title: page.title, slug: page.slug, kind: page.kind, summary: page.summary, tags: page.tags, body: page.body, path: page.path ?? null })) })),
      );
      if ('error' in result) setError(result.error);
      else {
        setAdded({ sections: result.sections, pages: result.pages });
        setPlan(null);
        router.refresh();
      }
    });

  const toggle = (slug: string) =>
    setSkipped((current) => {
      const next = new Set(current);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });

  return (
    <div className="stack">
      <Panel title={t('help.claude.title')} icon="assistant">
        <div className="stack">
          <p className="small muted">{t(center.pages.length ? 'help.claude.ledeExtend' : 'help.claude.lede')}</p>
          <Notice>{t('help.claude.privacy')}</Notice>
          <div className="field">
            <label htmlFor="help-claude-prompt">{t('help.claude.prompt')}</label>
            <textarea id="help-claude-prompt" className="textarea" rows={4} maxLength={MAX_PROMPT} value={prompt} disabled={!allowed('help.claude') || planning} placeholder={t('help.claude.promptPlaceholder')} onChange={(event) => setPrompt(event.target.value)} />
          </div>
          <AttachField attachments={attachments} disabled={planning} hint={t('help.claude.files')} />
          <div className="field">
            <label htmlFor="help-claude-reference">{t('help.claude.reference')}</label>
            <textarea id="help-claude-reference" className="textarea mono" rows={8} maxLength={MAX_REFERENCE} value={reference} disabled={!allowed('help.claude') || planning} placeholder={t('help.claude.referencePlaceholder')} onChange={(event) => setReference(event.target.value)} />
            <span className="hint">
              {t('help.claude.referenceHint')} · {format.number(reference.length)} / {format.number(MAX_REFERENCE)}
            </span>
          </div>
          <div className="row wrap">
            <button type="button" className="btn btn-primary" disabled={!allowed('help.claude') || planning || attachments.busy || (!prompt.trim() && !reference.trim() && !attachments.ids.length)} onClick={run}>
              <Icon name={planning ? 'refresh' : 'assistant'} size={16} className={planning ? 'spin' : undefined} />
              {planning ? t('help.claude.planning') : t('help.claude.plan')}
            </button>
            <span className="xs faint">{t('help.claude.modelHint')}</span>
          </div>
          {error ? <Notice tone="crit">{hasKey(error) ? t(error as MessageKey) : error}</Notice> : null}
          {added ? (
            <Notice tone="ok">
              {t('help.claude.added', { pages: added.pages, sections: added.sections })}{' '}
              <Link href={centerPath(project.slug, center.id)}>{t('help.claude.review')}</Link>
            </Notice>
          ) : null}
        </div>
      </Panel>
      {plan ? (
        <Panel
          title={t('help.claude.proposal')}
          icon="layers"
          actions={
            <>
              <button type="button" className="btn btn-sm" disabled={applying} onClick={() => setPlan(null)}>
                {t('help.claude.discard')}
              </button>
              <button type="button" className="btn btn-sm btn-primary" disabled={applying || !count || !allowed('help.write')} onClick={apply}>
                <Icon name={applying ? 'refresh' : 'check'} size={14} className={applying ? 'spin' : undefined} />
                {t('help.claude.apply', { count })}
              </button>
            </>
          }
        >
          <div className="stack">
            {plan.summary ? <p className="small"><InlineMarkdown text={plan.summary} /></p> : null}
            <p className="xs faint">{t('help.claude.proposalHint')}</p>
            {plan.sections.map((section) => (
              <div key={section.slug} className="hc-plan-section">
                <div className="hc-plan-head">
                  <Icon name={section.icon ?? 'book'} size={16} />
                  <b>{section.title}</b>
                  {existing.has(section.slug) ? <Chip tone="info">{t('help.claude.existingSection')}</Chip> : <Chip tone="accent">{t('help.claude.newSection')}</Chip>}
                  {section.description ? <span className="small muted">{section.description}</span> : null}
                </div>
                <ul className="hc-plan-pages">
                  {section.pages.map((page) => (
                    <li key={page.slug}>
                      <label className="check">
                        <input type="checkbox" checked={!skipped.has(page.slug)} onChange={() => toggle(page.slug)} />
                        <Icon name={KIND_ICON[page.kind]} size={14} className="faint" />
                        <b>{page.title}</b>
                        <Chip tone="muted">{t(`help.kind.${page.kind}`)}</Chip>
                        <span className="xs faint mono">/{page.path ?? page.slug}</span>
                      </label>
                      {page.summary ? <div className="small muted hc-plan-summary">{page.summary}</div> : null}
                      {page.body ? (
                        <details className="hc-plan-draft">
                          <summary className="xs">{t('help.claude.draft')}</summary>
                          <Draft body={page.body} />
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
