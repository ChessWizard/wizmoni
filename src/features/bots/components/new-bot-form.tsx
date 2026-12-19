'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { Audience, BotPurpose, Grant, PresetRole } from '@/core/bots/model';
import { AUDIENCES, BOT_DESCRIPTION_MAX, BOT_NAME_MAX, BOT_PURPOSES, PURPOSE_SHAPES, ROLE_SCOPES } from '@/core/bots/model';
import { useTranslator } from '@/shared/i18n/provider';
import { Segmented } from '@/shared/ui/interactive';
import { PageHead, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { saveBotAction } from '../actions';
import { presetPersona } from './bot-bits';

export function NewBotForm({ projects }: { projects: { id: string; slug: string; name: string }[] }) {
  const t = useTranslator();
  const router = useRouter();
  const [purpose, setPurpose] = useState<BotPurpose>('team');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [audience, setAudience] = useState<Audience>(PURPOSE_SHAPES.team.audience);
  const [projectIds, setProjectIds] = useState<string[]>(projects.length === 1 ? [projects[0].id] : []);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const shape = PURPOSE_SHAPES[purpose];
  const role: PresetRole = audience === 'external' ? 'public' : shape.role;

  const pick = (value: BotPurpose) => {
    setPurpose(value);
    setAudience(PURPOSE_SHAPES[value].audience);
  };

  const submit = () =>
    start(async () => {
      const grants: Grant[] = projectIds.map((projectId) => ({ projectId, role, scopes: [...ROLE_SCOPES[role]], resources: [] }));
      const saved = await saveBotAction(
        null,
        {
          name,
          description,
          purpose,
          audience,
          enabled: true,
          config: {
            persona: presetPersona(t, purpose),
            tone: shape.tone,
            answerLength: shape.answerLength,
            unknownPolicy: audience === 'external' ? 'handoff' : shape.unknownPolicy,
            handoffMessage: audience === 'external' || shape.unknownPolicy === 'handoff' ? t('bots.defaults.handoff') : '',
            actions: audience === 'external' ? 'none' : shape.actions,
          },
        },
        grants,
      );
      setResult(saved);
      if (saved && 'ok' in saved && saved.id) router.push(`/bots/${saved.id}`);
    });

  return (
    <div className="page">
      <PageHead eyebrow={t('bots.title')} title={t('bots.new')} lede={t('bots.newLede')} />
      <Panel>
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <fieldset className="bot-group stack-xs">
            <legend className="label">{t('bots.field.purpose')}</legend>
            <span className="hint">{t('bots.field.purposeHint')}</span>
            <div className="bot-presets">
              {BOT_PURPOSES.map((value) => (
                <button key={value} type="button" className={`bot-preset${purpose === value ? ' is-on' : ''}`} aria-pressed={purpose === value} onClick={() => pick(value)}>
                  <strong className="small">{t(`bots.purpose.${value}`)}</strong>
                  <span className="xs muted">{t(`bots.purpose.${value}Hint`)}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div className="form-grid">
            <div className="field">
              <label htmlFor="bot-name">{t('bots.field.name')}</label>
              <input id="bot-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={BOT_NAME_MAX} placeholder={t(`bots.purpose.${purpose}Name`)} required />
              <span className="hint">{t('bots.field.nameHint')}</span>
            </div>
            <div className="field">
              <span className="label">{t('bots.field.audience')}</span>
              <Segmented<Audience> value={audience} onChange={setAudience} options={AUDIENCES.map((value) => ({ value, label: t(`bots.audience.${value}`) }))} />
              <span className="hint">{t(`bots.audience.${audience}Hint`)}</span>
            </div>
            <div className="field full">
              <label htmlFor="bot-description">{t('bots.field.description')}</label>
              <input id="bot-description" className="input" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={BOT_DESCRIPTION_MAX} placeholder={t('bots.field.descriptionPlaceholder')} />
              <span className="hint">{t('bots.field.descriptionHint')}</span>
            </div>
          </div>

          <fieldset className="bot-group stack-xs">
            <legend className="label">{t('bots.field.projects')}</legend>
            <span className="hint">{t('bots.field.projectsHint', { role: t(`bots.role.${role}`) })}</span>
            {projects.length ? (
              <div className="check-grid">
                {projects.map((project) => (
                  <label key={project.id} className="check">
                    <input type="checkbox" checked={projectIds.includes(project.id)} onChange={(event) => setProjectIds((current) => (event.target.checked ? [...current, project.id] : current.filter((id) => id !== project.id)))} />
                    {project.name} <span className="mono small muted">{project.slug}</span>
                  </label>
                ))}
              </div>
            ) : (
              <span className="small muted">{t('bots.field.noProjects')}</span>
            )}
          </fieldset>

          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={pending || !name.trim()}>
              {t('bots.create')}
            </button>
          </div>
          <FormResultLine result={result} />
        </form>
      </Panel>
    </div>
  );
}
