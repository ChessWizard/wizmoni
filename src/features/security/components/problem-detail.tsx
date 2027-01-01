'use client';

import type { ReactNode } from 'react';
import { useId, useMemo, useState } from 'react';
import type { Guide, GuideCode, GuideLink } from '@/core/security/guides';
import { NO_SUBJECT, placeName, unfinished } from '@/core/security/guides';
import type { GuideChoice, GuidePlace } from '@/core/security/guides/model';
import type { Reference } from '@/core/security/references';
import { referenceText } from '@/core/security/references';
import type { ReportAttack } from '@/core/security/report/model';
import type { ReportFix, ReportPlace } from '@/core/security/report/problems';
import { attackAdvice, problemOf } from '@/core/security/report/problems';
import type { OwaspRisk } from '@/core/security/checks';
import { OWASP_URL } from '@/core/security/checks';
import { isCloudCheck } from '@/core/security/cloud';
import type { PlanStep, PlanTarget } from '@/core/security/scans';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { ButtonLink, Notice } from '@/shared/ui/primitives';
import { CodeBlock } from '@/shared/ui/rich/code-block';
import { SelectBox } from '@/shared/ui/select-box';
import { EvidenceLines, useReportWords, useSubjects } from './problem-parts';
import { NamedText, ResourceLink } from './scan-bits';

const PLACES_AT_ONCE = 6;
const MOST_NAMES = 4;

type Picked = Partial<Record<GuideChoice, GuidePlace>>;

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="sec-part">
      <h5>{title}</h5>
      {children}
    </section>
  );
}

export function StepList({ steps }: { steps: readonly string[] }) {
  return (
    <ol className="sec-fixes">
      {steps.map((step, index) => (
        <li key={index}>
          <InlineMarkdown text={step} />
        </li>
      ))}
    </ol>
  );
}

type CodeGroup = { choice: GuideChoice | null; codes: GuideCode[] };

/** Lines in their order; the ones that stand in for each other are kept together, so that only one of them is shown. */
function codeGroups(codes: readonly GuideCode[]): CodeGroup[] {
  const groups: CodeGroup[] = [];
  for (const item of codes) {
    const known = item.choice ? groups.find((group) => group.choice === item.choice) : undefined;
    if (known) known.codes.push(item);
    else groups.push({ choice: item.choice ?? null, codes: [item] });
  }
  return groups;
}

function Codes({ codes, picked, onPick }: { codes: readonly GuideCode[]; picked: Picked; onPick: (picked: Picked) => void }) {
  const t = useTranslator();
  const id = useId();
  const nameOf = (place: GuidePlace) => t(`security.guide.place.${place}`);
  return codeGroups(codes).map(({ choice, codes: items }, index) => {
    const places = [...new Set(items.map((item) => item.place))];
    const place = choice && picked[choice] && places.includes(picked[choice]) ? picked[choice] : places[0];
    const shown = choice ? items.filter((item) => item.place === place) : items;
    return (
      <div key={index} className="sec-codes">
        {choice && places.length > 1 ? (
          <div className="row wrap sec-way">
            <label className="small" htmlFor={`${id}-${index}`}>
              {t(`security.guide.choose.${choice}`)}
            </label>
            <SelectBox id={`${id}-${index}`} className="select" value={place} onChange={(event) => onPick({ ...picked, [choice]: event.target.value as GuidePlace })}>
              {places.map((item) => (
                <option key={item} value={item}>
                  {nameOf(item)}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        {shown.map((item, at) => (
          <CodeBlock key={at} code={item.code} lang={item.lang} name={placeName(item, (key) => t(key as MessageKey))} />
        ))}
      </div>
    );
  });
}

export function GuideLines({ guide }: { guide: Guide }) {
  const t = useTranslator();
  const [picked, setPicked] = useState<Picked>({});
  const cares = guide.care.filter((care) => care !== 'nothing');
  return (
    <div className="stack sec-lines">
      {cares.length ? (
        <Notice tone="warn">
          <div className="stack-xs small">
            <b>{t('security.guide.care')}</b>
            {cares.map((care) => (
              <span key={care}>{t(`security.guide.care.${care}`)}</span>
            ))}
          </div>
        </Notice>
      ) : null}
      <Codes codes={guide.change} picked={picked} onPick={setPicked} />
      {guide.apply.length ? (
        <>
          <h6>{t('security.guide.apply')}</h6>
          <Codes codes={guide.apply} picked={picked} onPick={setPicked} />
        </>
      ) : null}
      {guide.verify.length ? (
        <>
          <h6>{t('security.guide.verify')}</h6>
          <Codes codes={guide.verify} picked={picked} onPick={setPicked} />
        </>
      ) : null}
      {unfinished(guide) ? <span className="hint">{t('security.guide.placeholders')}</span> : null}
    </div>
  );
}

const hasLines = ({ guide }: { guide: Guide }) => guide.change.length > 0 || guide.verify.length > 0;

const shortNames = (names: readonly string[]) => names.slice(0, MOST_NAMES).join(', ') + (names.length > MOST_NAMES ? ` +${names.length - MOST_NAMES}` : '');

function Fixes({ fixes }: { fixes: readonly ReportFix[] }) {
  const t = useTranslator();
  const id = useId();
  const [at, setAt] = useState(0);
  const useful = fixes.filter(hasLines);
  const shown = useful[at] ?? useful[0];
  if (!shown) return null;
  return (
    <Part title={t('security.report.lines')}>
      {useful.length > 1 ? (
        <div className="row wrap sec-way">
          <label className="small" htmlFor={id}>
            {t('security.guide.for')}
          </label>
          <SelectBox id={id} className="select" value={String(useful.indexOf(shown))} onChange={(event) => setAt(Number(event.target.value))}>
            {useful.map((fix, index) => (
              <option key={index} value={String(index)}>
                {shortNames(fix.names)}
              </option>
            ))}
          </SelectBox>
        </div>
      ) : null}
      <GuideLines key={at} guide={shown.guide} />
    </Part>
  );
}

function Outside({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

function Sources({ references, links, owasp }: { references: readonly Reference[]; links: readonly GuideLink[]; owasp: OwaspRisk | null }) {
  const t = useTranslator();
  if (!references.length && !links.length && !owasp) return null;
  return (
    <dl className="sec-sources">
      {links.length ? (
        <div>
          <dt>{t('security.guide.links')}</dt>
          <dd>
            {links.map((link) => (
              <Outside key={link.url} href={link.url}>
                {link.name}
              </Outside>
            ))}
          </dd>
        </div>
      ) : null}
      {references.length || owasp ? (
        <div>
          <dt>{t('security.report.standards')}</dt>
          <dd>
            {owasp ? <Outside href={OWASP_URL}>{`OWASP ${owasp}:2025 ${t(`scan.owasp.${owasp}`)}`}</Outside> : null}
            {references.map((reference) => (
              <Outside key={`${reference.standard}:${reference.id}`} href={reference.url}>
                {referenceText(reference)}
              </Outside>
            ))}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function Place({ slug, place, showResource, open, actions }: { slug: string; place: ReportPlace; showResource: boolean; open: boolean; actions?: (target: PlanTarget) => ReactNode }) {
  const t = useTranslator();
  const { target } = place;
  return (
    <li>
      <div className="sec-place">
        <span className="grow small break">
          {showResource ? (
            <NamedText name={target.resourceId === null ? '' : place.name} text={place.message}>
              {target.resourceId === null ? t('security.result.project') : <ResourceLink slug={slug} id={target.resourceId} name={place.name} />}
            </NamedText>
          ) : (
            place.message
          )}
        </span>
        {actions ? <span className="row wrap sec-place-actions">{actions(target)}</span> : null}
      </div>
      {place.evidence.length ? (
        <details className="sec-details" open={open}>
          <summary>{t('security.result.evidence')}</summary>
          <EvidenceLines lines={place.evidence} />
        </details>
      ) : null}
    </li>
  );
}

export function ProblemDetail({ slug, step, showResource, actions }: { slug: string; step: PlanStep; showResource: boolean; actions?: (target: PlanTarget) => ReactNode }) {
  const t = useTranslator();
  const words = useReportWords();
  const subjects = useSubjects();
  const allowed = useAllowed();
  const problem = useMemo(() => problemOf(step, 1, subjects, words), [step, subjects, words]);
  const [all, setAll] = useState(false);
  const shown = all ? problem.places : problem.places.slice(0, PLACES_AT_ONCE);
  const left = problem.places.length - shown.length;
  return (
    <div className="sec-problem">
      {problem.about ? (
        <Part title={t('security.guide.why')}>
          <p className="small sec-text">{problem.about}</p>
        </Part>
      ) : null}
      <Part title={t('security.result.found')}>
        <ul className="sec-targets">
          {shown.map((place, index) => (
            <Place key={`${place.target.resourceId}|${place.target.subject}|${index}`} slug={slug} place={place} showResource={showResource} open={problem.places.length === 1} actions={actions} />
          ))}
        </ul>
        {left > 0 ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(true)}>
            {t('security.result.showRest', { count: left })}
          </button>
        ) : null}
      </Part>
      {problem.steps.length ? (
        <Part title={t('security.guide.steps')}>
          <StepList steps={problem.steps} />
        </Part>
      ) : null}
      {isCloudCheck(step.check) && allowed('security.cloud') ? (
        <div className="row wrap">
          <ButtonLink href={`/p/${slug}/security?tab=cloud`} icon="cloud" small>
            {t('security.problem.repairInCloud')}
          </ButtonLink>
        </div>
      ) : null}
      <Fixes fixes={problem.fixes} />
      <Sources references={problem.references} links={problem.links} owasp={problem.owasp} />
    </div>
  );
}

export function AttackAdviceDetail({ attack, fixes, action }: { attack: ReportAttack; fixes: number; action?: ReactNode }) {
  const t = useTranslator();
  const words = useReportWords();
  const subjects = useSubjects();
  const advice = useMemo(() => attackAdvice(attack, fixes, (attack.resourceId && subjects[attack.resourceId]) || NO_SUBJECT, words), [attack, fixes, subjects, words]);
  return (
    <div className="sec-problem">
      {advice.about ? (
        <Part title={t('security.guide.why')}>
          <p className="small sec-text">{advice.about}</p>
        </Part>
      ) : null}
      {advice.steps.length ? (
        <Part title={t('security.guide.steps')}>
          <StepList steps={advice.steps} />
          {action ? <div className="row wrap">{action}</div> : null}
        </Part>
      ) : null}
      {advice.guide ? <Fixes fixes={[{ names: [attack.resourceName], guide: advice.guide }]} /> : null}
      <Sources references={advice.references} links={advice.guide?.links ?? []} owasp={null} />
    </div>
  );
}
