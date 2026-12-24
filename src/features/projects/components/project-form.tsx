'use client';

import { useState, useTransition } from 'react';
import type { Environment } from '@/core/providers/registry';
import { ENVIRONMENTS, suggestedProviders } from '@/core/providers/registry';
import { projectHas } from '@/core/projects/traits';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { TechLogo } from '@/shared/ui/tech-logos';
import { createProjectAction, updateProjectAction } from '../actions';

/**
 * A project's name, what it is for, and where it runs. Where it runs decides which
 * providers are offered first (Google Cloud for cloud, Docker for on-premises, both for
 * hybrid); every provider stays available whatever is chosen.
 */
export function ProjectForm({ project }: { project?: { id: string; name: string; description: string | null; environment: Environment } }) {
  const t = useTranslator();
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [environment, setEnvironment] = useState<Environment>(project?.environment ?? 'CLOUD');
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; key: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          setMessage(null);
          const input = { name, description, environment };
          const result = project ? await updateProjectAction(project.id, input) : await createProjectAction(input);
          if (result?.error) setMessage({ tone: 'error', key: result.error });
          else if (project) setMessage({ tone: 'ok', key: 'form.saved' });
        });
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="project-name">{t('project.field.name')}</label>
          <input id="project-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="project-description">{t('project.field.description')}</label>
          <input id="project-description" className="input" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={300} />
        </div>
        <div className="field full">
          <span className="label">{t('project.field.environment')}</span>
          <div className="env-choice" role="radiogroup" aria-label={t('project.field.environment')}>
            {ENVIRONMENTS.map((value) => (
              <button key={value} type="button" role="radio" aria-checked={environment === value} className={`env-option${environment === value ? ' is-on' : ''}`} onClick={() => setEnvironment(value)}>
                <span className="row spread">
                  <b className="small">{t(`project.env.${value}` as MessageKey)}</b>
                  <span className="env-logos">
                    {suggestedProviders(value)
                      .filter((provider) => provider.tech)
                      .map((provider) => (provider.tech ? <TechLogo key={provider.id} tech={provider.tech} size={16} /> : null))}
                  </span>
                </span>
                <span className="xs muted">{t(`project.env.${value}.about` as MessageKey)}</span>
                {projectHas(value, 'installation') ? (
                  <span className="row xs env-opens">
                    <Icon name="server" size={13} />
                    {t('project.env.opens')}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      </div>
      {message ? <div className={message.tone === 'error' ? 'error-text' : 'chip ok'}>{t(message.key as MessageKey)}</div> : null}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={16} />}
          {project ? t('common.save') : t('project.create')}
        </button>
      </div>
    </form>
  );
}
