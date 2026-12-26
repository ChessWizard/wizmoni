'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { specFingerprint } from '@/core/agent/sandbox';
import { capStages, loadStages, peakRate, plannedRequests, stagesDuration } from '@/core/tests/load';
import type { ScenarioSettings, ScenarioType, TestTarget } from '@/core/tests/model';
import { isLoadType } from '@/core/tests/model';
import type { RiskLevel, RiskReason } from '@/core/tests/risk';
import { EXISTING_CAPS, effectiveCaps, isRisky } from '@/core/tests/risk';
import type { Note } from '@/core/tests/sandbox';
import { checkSpec, placeholdersOf } from '@/core/tests/sandbox';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { sandboxReadinessAction, startTestRunAction } from '../actions';
import { RiskChip, errorText, noteText, useSeconds } from './shared';

export interface RunSubject {
  id: string;
  name: string;
  type: ScenarioType;
  level: RiskLevel;
  reasons: RiskReason[];
  target: TestTarget;
  expected: string;
  settings: ScenarioSettings;
}

function SandboxReadiness({ projectId, spec }: { projectId: string; spec: unknown }) {
  const t = useTranslator();
  const [state, setState] = useState<{ agent: string | null; reasons: Note[] } | null>(null);
  useEffect(() => {
    let live = true;
    sandboxReadinessAction(projectId, spec)
      .then((result) => {
        if (live) setState({ agent: result.agent, reasons: result.reasons });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [projectId, spec]);
  if (!state) {
    return (
      <span className="small muted row" style={{ gap: 6 }}>
        <Icon name="refresh" size={13} className="spin" />
        {t('tests.sandbox.checking')}
      </span>
    );
  }
  if (!state.reasons.length) return <Notice tone="ok">{t('tests.sandbox.ready', { agent: state.agent ?? '' })}</Notice>;
  return (
    <Notice tone="warn">
      <ul className="stack" style={{ gap: 4, margin: 0, paddingLeft: 18 }}>
        {state.reasons.map((note, index) => (
          <li key={index}>{noteText(t, note)}</li>
        ))}
      </ul>
    </Notice>
  );
}

export function RunDialog({ project, subject, onClose }: { project: { id: string; slug: string }; subject: RunSubject; onClose: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const format = useFormat();
  const seconds = useSeconds();
  const [target, setTarget] = useState<TestTarget>(subject.target);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const risky = isRisky(subject.level);
  const spec = useMemo(() => (subject.settings.sandbox ? checkSpec(subject.settings.sandbox) : null), [subject.settings.sandbox]);
  const caps = effectiveCaps(target, subject.settings.guardrails);
  const stages = isLoadType(subject.type) ? capStages(loadStages(subject.type, subject.settings.load), caps) : null;
  const guarded = target === 'existing' && risky;
  const blocked = pending || (guarded && (!allowed('tests.runs.production') || confirm.trim() !== subject.expected)) || (target === 'sandbox' && !spec?.ok);

  const run = () =>
    start(async () => {
      setError(null);
      const result = await startTestRunAction(project.id, subject.id, { target, confirm });
      if ('error' in result) setError(result.error);
      else router.push(`/p/${project.slug}/tests/runs/${result.runId}`);
    });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('tests.run.dialogTitle', { name: subject.name })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className={guarded ? 'btn btn-danger' : 'btn btn-primary'} disabled={blocked} onClick={run}>
            <Icon name={pending ? 'refresh' : 'play'} size={14} className={pending ? 'spin' : undefined} />
            {t('tests.run.start')}
          </button>
        </div>
      }
    >
      <div className="form">
        <div className="row wrap" style={{ gap: 8 }}>
          <RiskChip level={subject.level} />
          {subject.reasons.map((reason) => (
            <span key={reason} className="small muted">
              {t(`tests.riskReason.${reason}` as MessageKey)}
            </span>
          ))}
        </div>
        <div className="field">
          <span className="label">{t('tests.field.target')}</span>
          <Segmented<TestTarget>
            value={target}
            options={[
              { value: 'existing', label: t('tests.target.existing') },
              { value: 'sandbox', label: t('tests.target.sandbox') },
            ]}
            onChange={setTarget}
          />
          <span className="hint">{t(`tests.targetHint.${target}` as MessageKey)}</span>
        </div>
        {stages ? <p className="small">{t('tests.load.preview', { rps: format.number(peakRate(stages), 1), duration: seconds(stagesDuration(stages)), requests: format.compact(plannedRequests(stages)) })}</p> : null}
        {target === 'sandbox' ? (
          spec?.ok ? (
            <div className="stack" style={{ gap: 8 }}>
              <SandboxReadiness projectId={project.id} spec={subject.settings.sandbox} />
              <div className="stack" style={{ gap: 2 }}>
                {spec.spec.services.map((service) => (
                  <span key={service.name} className="small mono">
                    {service.name} · {service.image}
                  </span>
                ))}
              </div>
              <span className="xs faint">
                {t('tests.sandbox.fingerprint')} <code>{specFingerprint(spec.spec)}</code>
              </span>
              {placeholdersOf(spec.spec).length ? <Notice tone="info">{t('tests.sandbox.placeholders', { file: '~/.wizmoni-agent/sandbox.env', names: placeholdersOf(spec.spec).join(', ') })}</Notice> : null}
            </div>
          ) : (
            <Notice tone="warn">{spec ? errorText(t, spec.error) : t('tests.run.noSandbox')}</Notice>
          )
        ) : null}
        {guarded ? (
          <div className="stack" style={{ gap: 8 }}>
            <Notice tone="warn">{t('tests.run.riskyExisting')}</Notice>
            <p className="small">
              {t('tests.run.caps', {
                rps: format.number(caps.maxRps),
                duration: seconds(caps.maxDurationSec),
                errors: format.number(subject.settings.guardrails.abortErrorPct, 1),
                p95: format.number(subject.settings.guardrails.abortP95Ms),
              })}
            </p>
            <span className="hint">{t('tests.run.capsLimit', { rps: format.number(EXISTING_CAPS.maxRps), duration: seconds(EXISTING_CAPS.maxDurationSec) })}</span>
            {!allowed('tests.runs.production') ? (
              <Notice tone="crit">{t('tests.error.riskyRole')}</Notice>
            ) : (
              <div className="field">
                <label className="label" htmlFor="tests-confirm">
                  {t('tests.run.confirm', { name: subject.expected })}
                </label>
                <input id="tests-confirm" className="input mono" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" spellCheck={false} />
              </div>
            )}
          </div>
        ) : null}
        {error ? <Notice tone="crit">{errorText(t, error)}</Notice> : null}
      </div>
    </Modal>
  );
}
