'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import type { AssertOp, AssertTarget } from '@/core/checks/model';
import { DNS_TYPES } from '@/core/checks/model';
import { effectiveKind, isGroup } from '@/core/resources/kinds';
import type { Severity } from '@/core/rules/types';
import type { OwaspRisk, ScanArea } from '@/core/security/checks';
import { OWASP_RISKS, SCAN_AREAS } from '@/core/security/checks';
import type { Holds, OwnCheckKind } from '@/core/security/own-check-kinds';
import { HOLDS, OWN_CHECK_AREA, OWN_CHECK_KINDS, OWN_TRIAL_MOST, VALUE_OPS, conditionTargets, isProjectCheck, ownCheckFits } from '@/core/security/own-check-kinds';
import type { OwnSpecs } from '@/core/security/own-checks';
import { OWN_RULE, resultMessage } from '@/core/security/results';
import { AssertionRows } from '@/features/reliability/components/assertion-rows';
import type { OwnCheckRow, OwnTrial } from '@/services/security/own-checks';
import { useTranslator } from '@/shared/i18n/provider';
import { CodeEditor } from '@/shared/ui/code-editor';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { ScanActionResult } from '../scan-actions';
import { saveOwnCheckAction, tryOwnCheckAction } from '../scan-actions';
import { EvidenceList } from './problem-parts';
import { NamedText, Outcome, STATE_TONE, useDynamic } from './scan-bits';
import type { ScanResourceOption } from './scan-dialog';
import { toggled } from './scan-dialog';

const BLANK: OwnSpecs = {
  http: { method: 'GET', path: '/', headers: [], follow: false, holds: 'all', conditions: [{ target: 'status', path: '', op: 'equals', value: '200' }] },
  template: { source: '' },
  sql: { statement: '', expect: 'empty', op: 'equals', value: '' },
  redis: { command: '', op: 'equals', value: '' },
  container: { path: '', op: 'equals', value: '' },
  config: { pattern: '', ignoreCase: true, expect: 'found' },
  port: { port: 0, expect: 'closed' },
  dns: { name: '', type: 'TXT', holds: 'all', conditions: [{ target: 'answers', path: '', op: 'contains', value: '' }] },
};

const SEVERITY_ORDER: readonly Severity[] = ['CRIT', 'WARN', 'INFO'];
const NO_VALUE: readonly AssertOp[] = ['exists', 'notExists'];
const SECRET_EXAMPLE = '{{secret.TOKEN}}';

type Fields<K extends OwnCheckKind> = { spec: OwnSpecs[K]; onChange: (change: Partial<OwnSpecs[K]>) => void };

function Field({ label, hint, wide, children }: { label: string; hint?: ReactNode; wide?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={wide ? 'field full' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function Compared({ label, spec, onChange }: { label: string; spec: { op: AssertOp; value: string }; onChange: (change: { op?: AssertOp; value?: string }) => void }) {
  const t = useTranslator();
  return (
    <Field label={label} wide>
      {(id) => (
        <div className="row wrap" style={{ gap: 6 }}>
          <SelectBox id={id} className="select sec-op" value={spec.op} onChange={(event) => onChange({ op: event.target.value as AssertOp })}>
            {VALUE_OPS.map((op) => (
              <option key={op} value={op}>
                {t(`check.op.${op}`)}
              </option>
            ))}
          </SelectBox>
          {NO_VALUE.includes(spec.op) ? null : <input className="input mono sec-value" value={spec.value} maxLength={2_000} aria-label={t('check.assert.value')} onChange={(event) => onChange({ value: event.target.value })} />}
        </div>
      )}
    </Field>
  );
}

function Conditions({ kind, spec, onChange }: { kind: 'http' | 'dns'; spec: Pick<OwnSpecs['http'], 'holds' | 'conditions'>; onChange: (change: Partial<Pick<OwnSpecs['http'], 'holds' | 'conditions'>>) => void }) {
  const t = useTranslator();
  return (
    <>
      <Field label={t('security.own.passes')} wide>
        {(id) => (
          <SelectBox id={id} className="select" value={spec.holds} onChange={(event) => onChange({ holds: event.target.value as Holds })}>
            {HOLDS.map((holds) => (
              <option key={holds} value={holds}>
                {t(`security.own.holds.${holds}`)}
              </option>
            ))}
          </SelectBox>
        )}
      </Field>
      <div className="field full">
        <span className="label">{t('security.own.conditions')}</span>
        <AssertionRows targets={conditionTargets(kind) as AssertTarget[]} addLabel={t('security.own.addCondition')} rows={spec.conditions} onChange={(conditions) => onChange({ conditions })} />
      </div>
    </>
  );
}

function HttpFields({ spec, onChange }: Fields<'http'>) {
  const t = useTranslator();
  const setHeader = (index: number, change: Partial<OwnSpecs['http']['headers'][number]>) => onChange({ headers: spec.headers.map((header, at) => (at === index ? { ...header, ...change } : header)) });
  return (
    <>
      <Field label={t('check.method')}>
        {(id) => (
          <SelectBox id={id} className="select" value={spec.method} onChange={(event) => onChange({ method: event.target.value as OwnSpecs['http']['method'] })}>
            {(['GET', 'HEAD', 'OPTIONS'] as const).map((method) => (
              <option key={method} value={method}>
                {method}
              </option>
            ))}
          </SelectBox>
        )}
      </Field>
      <Field label={t('security.own.path')} hint={t('security.own.pathHint')}>
        {(id) => <input id={id} className="input mono" value={spec.path} maxLength={2_000} placeholder="/admin" onChange={(event) => onChange({ path: event.target.value })} />}
      </Field>
      <div className="field full">
        <span className="label">{t('check.headers')}</span>
        <div className="stack-xs">
          {spec.headers.map((header, index) => (
            <div key={index} className="sec-duo">
              <input className="input mono sec-op" value={header.name} placeholder="authorization" aria-label={t('security.own.headerName')} onChange={(event) => setHeader(index, { name: event.target.value })} />
              <input className="input mono sec-value" value={header.value} placeholder={`Bearer ${SECRET_EXAMPLE}`} aria-label={t('security.own.headerValue')} onChange={(event) => setHeader(index, { value: event.target.value })} />
              <button type="button" className="btn btn-sm btn-ghost" aria-label={t('common.remove')} onClick={() => onChange({ headers: spec.headers.filter((_, at) => at !== index) })}>
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-sm btn-ghost sec-add" disabled={spec.headers.length >= 10} onClick={() => onChange({ headers: [...spec.headers, { name: '', value: '' }] })}>
            <Icon name="plus" size={13} />
            {t('check.addHeader')}
          </button>
        </div>
      </div>
      <label className="check full">
        <input type="checkbox" checked={spec.follow} onChange={(event) => onChange({ follow: event.target.checked })} />
        <span>{t('check.followRedirects')}</span>
      </label>
      <Conditions kind="http" spec={spec} onChange={onChange} />
    </>
  );
}

function TemplateFields({ spec, onChange }: Fields<'template'>) {
  const t = useTranslator();
  return (
    <div className="field full">
      <span className="label">{t('security.own.template')}</span>
      <CodeEditor value={spec.source} onChange={(source) => onChange({ source })} label={t('security.own.template')} minLines={10} maxLines={24} />
      <span className="hint">{t('security.own.templateHint')}</span>
    </div>
  );
}

function SqlFields({ spec, onChange }: Fields<'sql'>) {
  const t = useTranslator();
  return (
    <>
      <div className="field full">
        <span className="label">{t('security.own.statement')}</span>
        <CodeEditor value={spec.statement} onChange={(statement) => onChange({ statement })} label={t('security.own.statement')} minLines={4} maxLines={16} />
        <span className="hint">{t('security.own.statementHint')}</span>
      </div>
      <Field label={t('security.own.passes')} wide>
        {(id) => (
          <SelectBox id={id} className="select" value={spec.expect} onChange={(event) => onChange({ expect: event.target.value as OwnSpecs['sql']['expect'] })}>
            {(['empty', 'rows', 'value'] as const).map((expect) => (
              <option key={expect} value={expect}>
                {t(`security.own.expect.${expect}`)}
              </option>
            ))}
          </SelectBox>
        )}
      </Field>
      {spec.expect === 'value' ? <Compared label={t('security.own.firstValue')} spec={spec} onChange={onChange} /> : null}
    </>
  );
}

function RedisFields({ spec, onChange }: Fields<'redis'>) {
  const t = useTranslator();
  return (
    <>
      <Field label={t('security.own.command')} hint={t('security.own.commandHint')} wide>
        {(id) => <input id={id} className="input mono" value={spec.command} maxLength={500} placeholder="CONFIG GET protected-mode" onChange={(event) => onChange({ command: event.target.value })} />}
      </Field>
      <Compared label={t('security.own.answer')} spec={spec} onChange={onChange} />
    </>
  );
}

function ContainerFields({ spec, onChange }: Fields<'container'>) {
  const t = useTranslator();
  return (
    <>
      <Field label={t('security.own.setting')} hint={t('security.own.settingHint')} wide>
        {(id) => <input id={id} className="input mono" value={spec.path} maxLength={300} placeholder="HostConfig.ReadonlyRootfs" onChange={(event) => onChange({ path: event.target.value })} />}
      </Field>
      <Compared label={t('security.own.settingValue')} spec={spec} onChange={onChange} />
    </>
  );
}

function ConfigFields({ spec, onChange }: Fields<'config'>) {
  const t = useTranslator();
  return (
    <>
      <Field label={t('security.own.pattern')} hint={t('security.own.patternHint')} wide>
        {(id) => <input id={id} className="input mono" value={spec.pattern} maxLength={500} placeholder="server_tokens\s+off" onChange={(event) => onChange({ pattern: event.target.value })} />}
      </Field>
      <Field label={t('security.own.passes')}>
        {(id) => (
          <SelectBox id={id} className="select" value={spec.expect} onChange={(event) => onChange({ expect: event.target.value as OwnSpecs['config']['expect'] })}>
            {(['found', 'missing'] as const).map((expect) => (
              <option key={expect} value={expect}>
                {t(`security.own.expect.${expect}`)}
              </option>
            ))}
          </SelectBox>
        )}
      </Field>
      <label className="check sec-bottom">
        <input type="checkbox" checked={spec.ignoreCase} onChange={(event) => onChange({ ignoreCase: event.target.checked })} />
        <span>{t('security.own.ignoreCase')}</span>
      </label>
    </>
  );
}

function PortFields({ spec, onChange }: Fields<'port'>) {
  const t = useTranslator();
  return (
    <>
      <Field label={t('security.own.port')} hint={t('security.own.portHint')}>
        {(id) => <input id={id} className="input mono" type="number" min={1} max={65_535} value={spec.port || ''} placeholder="9000" onChange={(event) => onChange({ port: Number(event.target.value) })} />}
      </Field>
      <Field label={t('security.own.passes')}>
        {(id) => (
          <SelectBox id={id} className="select" value={spec.expect} onChange={(event) => onChange({ expect: event.target.value as OwnSpecs['port']['expect'] })}>
            {(['closed', 'open'] as const).map((expect) => (
              <option key={expect} value={expect}>
                {t(`security.own.expect.${expect}`)}
              </option>
            ))}
          </SelectBox>
        )}
      </Field>
    </>
  );
}

function DnsFields({ spec, onChange }: Fields<'dns'>) {
  const t = useTranslator();
  return (
    <>
      <Field label={t('check.dnsName')}>
        {(id) => <input id={id} className="input mono" value={spec.name} maxLength={253} placeholder="_dmarc.example.com" onChange={(event) => onChange({ name: event.target.value })} />}
      </Field>
      <Field label={t('check.dnsType')}>
        {(id) => (
          <SelectBox id={id} className="select" value={spec.type} onChange={(event) => onChange({ type: event.target.value as OwnSpecs['dns']['type'] })}>
            {DNS_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </SelectBox>
        )}
      </Field>
      <Conditions kind="dns" spec={spec} onChange={onChange} />
    </>
  );
}

function SpecFields({ kind, specs, onChange }: { kind: OwnCheckKind; specs: OwnSpecs; onChange: (specs: OwnSpecs) => void }) {
  const change = <K extends OwnCheckKind>(own: K) => (part: Partial<OwnSpecs[K]>) => onChange({ ...specs, [own]: { ...specs[own], ...part } });
  switch (kind) {
    case 'http':
      return <HttpFields spec={specs.http} onChange={change('http')} />;
    case 'template':
      return <TemplateFields spec={specs.template} onChange={change('template')} />;
    case 'sql':
      return <SqlFields spec={specs.sql} onChange={change('sql')} />;
    case 'redis':
      return <RedisFields spec={specs.redis} onChange={change('redis')} />;
    case 'container':
      return <ContainerFields spec={specs.container} onChange={change('container')} />;
    case 'config':
      return <ConfigFields spec={specs.config} onChange={change('config')} />;
    case 'port':
      return <PortFields spec={specs.port} onChange={change('port')} />;
    case 'dns':
      return <DnsFields spec={specs.dns} onChange={change('dns')} />;
  }
}

function Trials({ trials }: { trials: readonly OwnTrial[] }) {
  const t = useTranslator();
  const say = useDynamic();
  const place = useRef<HTMLElement | null>(null);
  useEffect(() => {
    place.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [trials]);
  return (
    <section ref={place} className="sec-block" aria-live="polite">
      <b className="small">{t('security.own.trial')}</b>
      <span className="hint">{t('security.own.trialHint', { count: OWN_TRIAL_MOST })}</span>
      <ul className="sec-targets">
        {trials.map(({ resourceId, resourceName, outcome }) => (
          <li key={resourceId ?? 'project'}>
            <div className="sec-place">
              <Chip tone={STATE_TONE[outcome.state]}>{t(`scan.state.${outcome.state}`)}</Chip>
              <span className="grow small break">
                <NamedText name={resourceId === null ? '' : resourceName} text={resultMessage({ check: outcome.key, rule: OWN_RULE, state: outcome.state, params: outcome.params, reason: outcome.reason, resourceName }, say)}>
                  {resourceId === null ? t('security.result.project') : resourceName}
                </NamedText>
              </span>
            </div>
            <EvidenceList row={{ check: outcome.key, evidence: outcome.evidence }} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OwnCheckDialog({ projectId, check, resources, onClose }: { projectId: string; check: OwnCheckRow | null; resources: readonly ScanResourceOption[]; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [name, setName] = useState(check?.name ?? '');
  const [kind, setKind] = useState<OwnCheckKind>(check?.kind ?? 'http');
  const [specs, setSpecs] = useState<OwnSpecs>(check ? { ...BLANK, [check.kind]: check.spec } : BLANK);
  const [picked, setPicked] = useState<ScanArea | null>(check?.area ?? null);
  const area = picked ?? OWN_CHECK_AREA[kind];
  const [severity, setSeverity] = useState<Severity>(check?.severity ?? 'WARN');
  const [owasp, setOwasp] = useState<OwaspRisk | ''>(check?.owasp ?? '');
  const [about, setAbout] = useState(check?.about ?? '');
  const [fix, setFix] = useState(check?.fix ?? '');
  const [chosen, setChosen] = useState<string[]>(check?.resourceIds ?? []);
  const [reach, setReach] = useState<'all' | 'chosen'>(check?.resourceIds.length ? 'chosen' : 'all');
  const [secrets, setSecrets] = useState((check?.secretNames ?? []).map((secret) => ({ name: secret, value: '' })));
  const [trials, setTrials] = useState<OwnTrial[] | null>(null);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [work, setWork] = useState<'try' | 'save' | null>(null);
  const [pending, start] = useTransition();
  const fitting = resources.filter((resource) => resource.enabled && !isGroup(resource.kind) && ownCheckFits({ kind, resourceIds: [] }, { id: resource.id, kind: effectiveKind(resource.kind, resource.memberKind) }));
  const placed = isProjectCheck({ kind }) || reach === 'all' ? [] : chosen.filter((id) => fitting.some((resource) => resource.id === id));
  const incomplete = !name.trim() || (!isProjectCheck({ kind }) && reach === 'chosen' && !placed.length);
  const input = () => ({ name, about, fix, kind, area, severity, owasp: owasp || null, enabled: check?.enabled ?? true, resourceIds: placed, spec: specs[kind], secrets: kind === 'http' ? secrets.filter((secret) => secret.name.trim()) : [] });

  const tryIt = () => {
    setWork('try');
    start(async () => {
      setResult(null);
      setTrials(null);
      const outcome = await tryOwnCheckAction(projectId, check?.id ?? null, input());
      if ('error' in outcome) setResult(outcome);
      else setTrials(outcome.trials);
    });
  };
  const save = () => {
    setWork('save');
    start(async () => {
      const outcome = await saveOwnCheckAction(projectId, check?.id ?? null, input());
      setResult(outcome);
      if ('ok' in outcome) {
        onClose();
        router.refresh();
      }
    });
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={check ? t('security.own.edit') : t('security.own.new')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn" disabled={pending || incomplete} onClick={tryIt}>
            <Icon name={pending && work === 'try' ? 'refresh' : 'play'} size={14} className={pending && work === 'try' ? 'spin' : undefined} />
            {t('security.own.try')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || incomplete} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </>
      }
    >
      <div className="form">
        <Field label={t('security.profile.name')} wide>
          {(id) => <input id={id} className="input" value={name} maxLength={120} placeholder={t('security.own.namePlaceholder')} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <fieldset className="sec-block">
          <legend>{t('security.own.kind')}</legend>
          <div className="sec-choices">
            {OWN_CHECK_KINDS.map((item) => (
              <button key={item} type="button" className={item === kind ? 'sec-choice is-on' : 'sec-choice'} aria-pressed={item === kind} onClick={() => setKind(item)}>
                <b>{t(`security.own.kind.${item}`)}</b>
                <span className="xs muted">{t(`security.own.kindHint.${item}`)}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <div className="form-grid">
          <SpecFields kind={kind} specs={specs} onChange={setSpecs} />
        </div>
        {kind === 'http' ? (
          <fieldset className="sec-block">
            <legend>{t('check.secrets')}</legend>
            {secrets.map((secret, index) => (
              <div key={index} className="sec-duo">
                <input className="input mono sec-op" value={secret.name} placeholder="TOKEN" aria-label={t('security.own.secretName')} onChange={(event) => setSecrets(secrets.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)))} />
                <PasswordInput
                  className="input mono"
                  value={secret.value}
                  autoComplete="off"
                  aria-label={t('security.own.secretValue')}
                  placeholder={check?.secretNames.includes(secret.name) ? t('check.secretKept') : ''}
                  onChange={(event) => setSecrets(secrets.map((item, at) => (at === index ? { ...item, value: event.target.value } : item)))}
                />
                <button type="button" className="btn btn-sm btn-ghost" aria-label={t('common.remove')} onClick={() => setSecrets(secrets.filter((_, at) => at !== index))}>
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
            <button type="button" className="btn btn-sm btn-ghost sec-add" disabled={secrets.length >= 20} onClick={() => setSecrets([...secrets, { name: '', value: '' }])}>
              <Icon name="plus" size={13} />
              {t('check.addSecret')}
            </button>
            <span className="hint">
              {t('security.own.secretHint', { example: SECRET_EXAMPLE })} {t('check.secretsHint')}
            </span>
          </fieldset>
        ) : null}
        {isProjectCheck({ kind }) ? null : (
          <fieldset className="sec-block">
            <legend>{t('security.own.where')}</legend>
            <Segmented
              value={reach}
              onChange={setReach}
              options={[
                { value: 'all', label: t('security.own.where.all', { count: fitting.length }) },
                { value: 'chosen', label: t('security.scan.reach.resources') },
              ]}
            />
            {reach === 'chosen' ? (
              <div className="check-list sec-scroll">
                {fitting.map((resource) => (
                  <label key={resource.id} className="check">
                    <input type="checkbox" checked={chosen.includes(resource.id)} onChange={() => setChosen(toggled(chosen, resource.id))} />
                    <ResourceMark kind={resource.kind} memberKind={resource.memberKind} size={14} />
                    <span className="trunc">{resource.name}</span>
                  </label>
                ))}
              </div>
            ) : null}
            {fitting.length ? null : <span className="hint">{t('security.own.error.nowhere')}</span>}
          </fieldset>
        )}
        <fieldset className="sec-block">
          <legend>{t('security.own.finding')}</legend>
          <div className="form-grid">
            <Field label={t('security.own.severity')}>
              {(id) => (
                <SelectBox id={id} className="select" value={severity} onChange={(event) => setSeverity(event.target.value as Severity)}>
                  {SEVERITY_ORDER.map((item) => (
                    <option key={item} value={item}>
                      {t(`severity.${item}`)}
                    </option>
                  ))}
                </SelectBox>
              )}
            </Field>
            <Field label={t('security.run.area')}>
              {(id) => (
                <SelectBox id={id} className="select" value={area} onChange={(event) => setPicked(event.target.value as ScanArea)}>
                  {SCAN_AREAS.map((item) => (
                    <option key={item} value={item}>
                      {t(`scan.area.${item}`)}
                    </option>
                  ))}
                </SelectBox>
              )}
            </Field>
            <Field label={t('security.own.owasp')} wide>
              {(id) => (
                <SelectBox id={id} className="select" value={owasp} onChange={(event) => setOwasp(event.target.value as OwaspRisk | '')}>
                  <option value="">{t('security.own.owaspNone')}</option>
                  {OWASP_RISKS.map((risk) => (
                    <option key={risk} value={risk}>
                      {`${risk} ${t(`scan.owasp.${risk}`)}`}
                    </option>
                  ))}
                </SelectBox>
              )}
            </Field>
            <Field label={t('security.guide.why')} wide>
              {(id) => <textarea id={id} className="input" rows={2} maxLength={4_000} value={about} onChange={(event) => setAbout(event.target.value)} />}
            </Field>
            <Field label={t('security.guide.steps')} hint={t('security.own.fixHint')} wide>
              {(id) => <textarea id={id} className="input" rows={3} maxLength={4_000} value={fix} onChange={(event) => setFix(event.target.value)} />}
            </Field>
          </div>
        </fieldset>
        {trials ? <Trials trials={trials} /> : null}
        {result && 'error' in result ? <Outcome result={result} /> : null}
      </div>
    </Modal>
  );
}
