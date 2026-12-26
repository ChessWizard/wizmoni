'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { HelpLanguage } from '@/core/help/model';
import { MAX_DOMAINS } from '@/core/help/model';
import type { HelpLanguageStyle, HelpPageStyle, HelpRedirect, HelpRouting as Routing, HelpTarget } from '@/core/help/routing';
import { HELP_LANGUAGE_STYLES, HELP_PAGE_STYLES, MAX_REDIRECTS, locateHelp, routeProblems } from '@/core/help/routing';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { HelpCenterView, HelpDomainView } from '@/services/help/centers';
import type { DomainCheck } from '@/services/status/domains';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { DomainResult } from '@/features/status/components/status-settings';
import { addHelpDomainAction, checkHelpDomainAction, removeHelpDomainAction, saveHelpRoutingAction, updateHelpDomainAction } from '../actions';
import type { HelpScreenData } from './help-screen';

function cleanSegment(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

function cleanPath(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9/-]/g, '-');
}

function Examples({ center, routing }: { center: HelpCenterView; routing: Routing }) {
  const t = useTranslator();
  const route = useMemo(() => ({ ...center.route, routing }), [center.route, routing]);
  const verified = center.domains.find((domain) => domain.verifiedAt !== null && domain.primary) ?? center.domains.find((domain) => domain.verifiedAt !== null) ?? center.domains[0] ?? null;
  const host = verified ? { host: verified.host, language: routing.languageStyle === 'domain' ? verified.language : null } : null;
  const firstPage = center.route.pages[0]?.slug ?? null;
  const firstSection = center.route.sections[0] ?? null;
  const targets: { label: MessageKey; target: HelpTarget }[] = [
    { label: 'help.routing.example.home', target: { kind: 'home' } },
    ...(firstPage ? [{ label: 'help.routing.example.page' as MessageKey, target: { kind: 'page', page: firstPage } as HelpTarget }] : []),
    ...(firstSection && routing.pageStyle === 'section' ? [{ label: 'help.routing.example.section' as MessageKey, target: { kind: 'section', section: firstSection } as HelpTarget }] : []),
    { label: 'help.routing.example.search', target: { kind: 'search' } },
  ];
  const languages = [center.language, ...center.languages].slice(0, 3);
  const show = (target: HelpTarget, language: HelpLanguage) => {
    if (!host) return locateHelp(route, target, language, { host: null, language: null }).path;
    const location = locateHelp(route, target, language, host);
    return `https://${location.host ?? host.host}${location.path}`;
  };
  return (
    <div className="hc-route-examples">
      <span className="label">{host ? t('help.routing.examplesDomain', { host: host.host }) : t('help.routing.examplesConsole')}</span>
      <table className="table">
        <tbody>
          {targets.map((item) => (
            <tr key={item.label}>
              <th scope="row" className="small">
                {t(item.label)}
              </th>
              <td>
                <div className="stack" style={{ gap: 2 }}>
                  {languages.map((code) => (
                    <code key={code} className="xs">
                      <span className="faint">{code.toUpperCase()} </span>
                      {show(item.target, code)}
                    </code>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RoutingPanel({ center }: { center: HelpCenterView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [routing, setRouting] = useState<Routing>(center.routing);
  const [result, setResult] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const readOnly = !allowed('help.centers.routing');
  const patch = (change: Partial<Routing>) => setRouting((current) => ({ ...current, ...change }));
  const setRedirect = (index: number, change: Partial<HelpRedirect>) => patch({ redirects: routing.redirects.map((item, at) => (at === index ? { ...item, ...change } : item)) });
  const problems = useMemo(() => routeProblems({ ...center.route, routing }), [center.route, routing]);
  const save = () =>
    start(async () => {
      const saved = await saveHelpRoutingAction(center.id, { ...routing, redirects: routing.redirects.filter((item) => item.from.trim() || item.to.trim()) });
      setResult('error' in saved ? { tone: 'crit', text: t(saved.error as MessageKey) } : { tone: 'ok', text: t('form.saved') });
      if (!('error' in saved)) router.refresh();
    });
  return (
    <Panel title={t('help.routing.title')} icon="link">
      <div className="stack">
        <p className="small muted">{t('help.routing.lede')}</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="help-routing-language">{t('help.routing.languageStyle')}</label>
            <SelectBox id="help-routing-language" className="select" value={routing.languageStyle} disabled={readOnly} onChange={(event) => patch({ languageStyle: event.target.value as HelpLanguageStyle })}>
              {HELP_LANGUAGE_STYLES.map((style) => (
                <option key={style} value={style}>
                  {t(`help.routing.languageStyle.${style}`)}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t(`help.routing.languageStyle.${routing.languageStyle}Hint`)}</span>
          </div>
          <div className="field">
            <label htmlFor="help-routing-page">{t('help.routing.pageStyle')}</label>
            <SelectBox id="help-routing-page" className="select" value={routing.pageStyle} disabled={readOnly} onChange={(event) => patch({ pageStyle: event.target.value as HelpPageStyle })}>
              {HELP_PAGE_STYLES.map((style) => (
                <option key={style} value={style}>
                  {t(`help.routing.pageStyle.${style}`)}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t(`help.routing.pageStyle.${routing.pageStyle}Hint`)}</span>
          </div>
          <div className="field">
            <label htmlFor="help-routing-search">{t('help.routing.searchPath')}</label>
            <div className="input-group">
              <span className="input-prefix small faint">/</span>
              <input id="help-routing-search" className="input mono" value={routing.searchPath} maxLength={64} disabled={readOnly} onChange={(event) => patch({ searchPath: cleanSegment(event.target.value) })} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="help-routing-base">{t('help.routing.basePath')}</label>
            <input id="help-routing-base" className="input mono" value={routing.basePath} maxLength={120} placeholder="/docs" disabled={readOnly} onChange={(event) => patch({ basePath: cleanPath(event.target.value) })} />
            <span className="hint">{t('help.routing.basePathHint')}</span>
          </div>
        </div>
        <Examples center={center} routing={routing} />
        {problems.length ? (
          <Notice tone="warn">
            <b>{t('help.routing.problems')}</b>
            <ul className="small">
              {problems.slice(0, 8).map((problem, index) => (
                <li key={index}>
                  <code>/{problem.path}</code> · {LANGUAGE_INFO[problem.language].native}: {t(`help.routing.problem.${problem.kind}`, { pages: problem.pages.join(', ') })}
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}
        <div className="field">
          <span className="label">{t('help.routing.redirects')}</span>
          <span className="hint">{t('help.routing.redirectsHint')}</span>
          {routing.redirects.map((item, index) => (
            <div key={index} className="hc-redirect-row">
              <input className="input mono" value={item.from} maxLength={300} placeholder="/old/path" aria-label={t('help.routing.from')} disabled={readOnly} onChange={(event) => setRedirect(index, { from: event.target.value })} />
              <Icon name="chevron" size={14} className="faint" />
              <input className="input mono" value={item.to} maxLength={500} placeholder="/new/path · https://" aria-label={t('help.routing.to')} disabled={readOnly} onChange={(event) => setRedirect(index, { to: event.target.value })} />
              <label className="check small">
                <input type="checkbox" checked={item.permanent} disabled={readOnly} onChange={(event) => setRedirect(index, { permanent: event.target.checked })} />
                {t('help.routing.permanent')}
              </label>
              <button type="button" className="btn btn-sm btn-ghost" disabled={readOnly} onClick={() => patch({ redirects: routing.redirects.filter((_, at) => at !== index) })} aria-label={t('common.remove')} title={t('common.remove')}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
          {allowed('help.centers.routing') && routing.redirects.length < MAX_REDIRECTS ? (
            <div>
              <button type="button" className="btn btn-sm" onClick={() => patch({ redirects: [...routing.redirects, { from: '', to: '', permanent: true }] })}>
                <Icon name="plus" size={14} />
                {t('help.routing.addRedirect')}
              </button>
            </div>
          ) : null}
        </div>
        {allowed('help.centers.routing') ? (
          <div className="row wrap">
            <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
              <Icon name={pending ? 'refresh' : 'check'} size={16} className={pending ? 'spin' : undefined} />
              {t('common.save')}
            </button>
            {result ? <Notice tone={result.tone}>{result.text}</Notice> : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function DomainRow({ center, domain, consoleHost, languageStyle }: { center: HelpCenterView; domain: HelpDomainView; consoleHost: string | null; languageStyle: HelpLanguageStyle }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [check, setCheck] = useState<DomainCheck | { error: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [checking, startCheck] = useTransition();
  const update = (patch: { language?: HelpLanguage | null; primary?: true }) =>
    start(async () => {
      const result = await updateHelpDomainAction(center.id, domain.id, patch);
      setError('error' in result ? result.error : null);
      router.refresh();
    });
  const offered = [center.language, ...center.languages];
  return (
    <li className="hc-domain">
      <div className="row wrap">
        <code className="grow">{domain.host}</code>
        {domain.primary ? <Chip tone="accent">{t('help.domain.primary')}</Chip> : null}
        {domain.verifiedAt !== null ? (
          <Chip tone="ok" title={format.dateTime(domain.verifiedAt)}>
            {t('help.domain.verified')}
          </Chip>
        ) : (
          <Chip tone="warn">{t('help.domain.unverified')}</Chip>
        )}
        {domain.language ? <Chip tone="muted">{LANGUAGE_INFO[domain.language].native}</Chip> : null}
      </div>
      <div className="row wrap">
        <SelectBox className="select hc-select-sm" value={domain.language ?? ''} disabled={!allowed('help.centers.domains') || pending} aria-label={t('help.domain.language')} onChange={(event) => update({ language: (event.target.value || null) as HelpLanguage | null })}>
          <option value="">{t('help.domain.anyLanguage')}</option>
          {offered.map((code) => (
            <option key={code} value={code}>
              {LANGUAGE_INFO[code].native}
            </option>
          ))}
        </SelectBox>
        {!domain.primary && allowed('help.centers.domains') ? (
          <button type="button" className="btn btn-sm" disabled={pending} onClick={() => update({ primary: true })}>
            {t('help.domain.makePrimary')}
          </button>
        ) : null}
        {allowed('help.centers.domains') ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={checking || !center.enabled}
            onClick={() =>
              startCheck(async () => {
                setCheck(await checkHelpDomainAction(center.id, domain.id));
                router.refresh();
              })
            }
          >
            <Icon name={checking ? 'refresh' : 'check'} size={14} className={checking ? 'spin' : undefined} />
            {t('statusPage.domain.check')}
          </button>
        ) : null}
        <CopyButton text={`https://${domain.host}/`} />
        <span className="grow" />
        {allowed('help.centers.domains') ? (
          <ConfirmButton
            label={<Icon name="trash" size={14} />}
            title={t('help.domain.removeTitle', { host: domain.host })}
            body={t('help.domain.removeBody')}
            confirmLabel={t('common.remove')}
            variant="ghost"
            small
            onConfirm={async () => {
              const result = await removeHelpDomainAction(center.id, domain.id);
              if ('error' in result) setError(result.error);
              router.refresh();
            }}
          />
        ) : null}
      </div>
      {domain.language && languageStyle !== 'domain' ? <span className="hint">{t('help.domain.languageInactive')}</span> : null}
      {domain.verifiedAt === null ? (
        <ol className="small">
          <li>{t('statusPage.domain.step1', { domain: domain.host })}</li>
          <li>{t('statusPage.domain.step2', { domain: domain.host, target: consoleHost ?? t('statusPage.domain.consoleHost') })}</li>
          <li>{t('help.domain.step3')}</li>
        </ol>
      ) : null}
      {!center.enabled ? <span className="hint">{t('help.domain.enableFirst')}</span> : null}
      {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
      {check ? <DomainResult check={check} /> : null}
    </li>
  );
}

function DomainsPanel({ data, center }: { data: HelpScreenData; center: HelpCenterView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [host, setHost] = useState('');
  const [language, setLanguage] = useState<HelpLanguage | ''>('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const consoleHost = data.consoleUrl ? new URL(data.consoleUrl).host : null;
  const add = () =>
    start(async () => {
      const result = await addHelpDomainAction(center.id, { host, language: language || null, primary: false });
      if ('error' in result) setError(result.error);
      else {
        setError(null);
        setHost('');
        setLanguage('');
        router.refresh();
      }
    });
  return (
    <Panel title={t('help.domain.title')} icon="globe">
      <div className="stack">
        <div className="small muted">{t('help.domain.ledeMany')}</div>
        {center.domains.length ? (
          <ul className="hc-domains">
            {center.domains.map((domain) => (
              <DomainRow key={domain.id} center={center} domain={domain} consoleHost={consoleHost} languageStyle={center.routing.languageStyle} />
            ))}
          </ul>
        ) : (
          <p className="small faint">{t('help.domain.none')}</p>
        )}
        {allowed('help.centers.domains') && center.domains.length < MAX_DOMAINS ? (
          <div className="hc-domain-add">
            <input className="input mono" value={host} maxLength={253} placeholder="help.example.com" aria-label={t('statusPage.domain.field')} onChange={(event) => setHost(event.target.value)} />
            <SelectBox className="select" value={language} aria-label={t('help.domain.language')} onChange={(event) => setLanguage(event.target.value as HelpLanguage | '')}>
              <option value="">{t('help.domain.anyLanguage')}</option>
              {[center.language, ...center.languages].map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_INFO[code].native}
                </option>
              ))}
            </SelectBox>
            <button type="button" className="btn btn-primary" disabled={pending || !host.trim()} onClick={add}>
              <Icon name={pending ? 'refresh' : 'plus'} size={16} className={pending ? 'spin' : undefined} />
              {t('help.domain.add')}
            </button>
          </div>
        ) : null}
        <span className="hint">{t('help.domain.hint')}</span>
        {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
      </div>
    </Panel>
  );
}

export function HelpRouting({ data, center }: { data: HelpScreenData; center: HelpCenterView }) {
  return (
    <div className="stack">
      <DomainsPanel data={data} center={center} />
      <RoutingPanel key={JSON.stringify(center.routing)} center={center} />
    </div>
  );
}
