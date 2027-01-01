'use client';

import { useId } from 'react';
import type { ReportSubject } from '@/core/security/report/model';
import type { ReportFormat, ReportLanguage, ScanReportSettings } from '@/core/security/report-settings';
import { REPORT_LINK_DAYS } from '@/core/reports/model';
import { REPORT_CONTENTS, REPORT_FORMATS, REPORT_LANGUAGES, reportFormatsFor, reportHref, storedReportHref } from '@/core/security/report-settings';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useTimeZone } from '@/shared/lib/clock';
import { downloadMade } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { DownloadMenu } from '@/shared/ui/download-menu';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { ScanRunRow } from '@/services/security/scans';
import { useDynamic } from './scan-bits';

/** Writes a report at that moment, in the language of the reader, and downloads it. */
export function ReportMenu({ projectId, of, id, look = 'button' }: { projectId: string; of: ReportSubject; id: string; look?: 'button' | 'icon' }) {
  const t = useTranslator();
  const timeZone = useTimeZone();
  const choices = reportFormatsFor(of).map((format) => ({
    key: format,
    label: t(`files.format.${format}`),
    get: () => downloadMade(withBasePath(reportHref({ of, id, projectId, format, timeZone })), `security.${format}`),
  }));
  return <DownloadMenu choices={choices} label={t('security.report.download')} title={t('security.report.downloadHint')} look={look} />;
}

/** The files a scan left behind, as its plan asked for. */
export function StoredReports({ run }: { run: Pick<ScanRunRow, 'id' | 'reports' | 'reportError' | 'reporting'> }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  if (!run.reports.length && !run.reportError && !run.reporting) return null;
  return (
    <div className="stack-sm">
      {run.reports.length || run.reporting ? (
        <div className="row wrap sec-files">
          <span className="small muted">{t('security.report.stored')}</span>
          {run.reports.map((file) => (
            <a key={`${file.format}-${file.locale}`} className="sec-file" href={withBasePath(storedReportHref(run.id, file.format))} download>
              <Icon name="file" size={13} />
              {t(`files.format.${file.format}`)}
              <span className="xs muted">{format.bytes(file.size)}</span>
            </a>
          ))}
          {run.reporting ? (
            <span className="small muted row" role="status">
              <Icon name="refresh" size={13} className="spin" />
              {t('security.report.making')}
            </span>
          ) : null}
        </div>
      ) : null}
      {run.reportError ? (
        <Notice tone="warn">
          <span className="small">{t('security.report.failed', { reason: say(run.reportError, undefined, run.reportError) })}</span>
        </Notice>
      ) : null}
    </div>
  );
}

/** The same files as short links, for a row of the scan log. */
export function ReportLinks({ run }: { run: Pick<ScanRunRow, 'id' | 'reports'> }) {
  const t = useTranslator();
  if (!run.reports.length) return null;
  return (
    <span className="row wrap xs" style={{ gap: 8 }}>
      {run.reports.map((file) => (
        <a key={`${file.format}-${file.locale}`} className="row" style={{ gap: 3 }} href={withBasePath(storedReportHref(run.id, file.format))} title={t(`files.format.${file.format}`)} download>
          <Icon name="download" size={11} />
          {file.format.toUpperCase()}
        </a>
      ))}
    </span>
  );
}

/** Which files a scan writes when it ends, and what stands in them. */
export function ReportSettingsFields({ value, messages, onChange }: { value: ScanReportSettings; messages: boolean; onChange: (value: ScanReportSettings) => void }) {
  const t = useTranslator();
  const id = useId();
  const set = (change: Partial<ScanReportSettings>) => onChange({ ...value, ...change });
  const toggle = (format: ReportFormat) => set({ formats: REPORT_FORMATS.filter((item) => (item === format ? !value.formats.includes(item) : value.formats.includes(item))) });
  return (
    <fieldset className="sec-block">
      <legend>{t('security.report.settings')}</legend>
      <span className="hint">{t('security.report.settingsHint')}</span>
      <div className="check-list">
        {REPORT_FORMATS.map((format) => (
          <label key={format} className="check">
            <input type="checkbox" checked={value.formats.includes(format)} onChange={() => toggle(format)} />
            <span>{t(`files.format.${format}`)}</span>
          </label>
        ))}
      </div>
      {value.formats.length ? (
        <>
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`${id}-language`}>{t('security.report.language')}</label>
              <SelectBox id={`${id}-language`} className="select" value={value.language} onChange={(event) => set({ language: event.target.value as ReportLanguage })}>
                {REPORT_LANGUAGES.map((language) => (
                  <option key={language} value={language}>
                    {t(`language.${language}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor={`${id}-contents`}>{t('security.report.contents')}</label>
              <SelectBox id={`${id}-contents`} className="select" value={value.contents} onChange={(event) => set({ contents: event.target.value as ScanReportSettings['contents'] })}>
                {REPORT_CONTENTS.map((contents) => (
                  <option key={contents} value={contents}>
                    {t(`security.report.contents.${contents}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
          </div>
          <label className="check">
            <input type="checkbox" checked={value.attacks} onChange={(event) => set({ attacks: event.target.checked })} />
            <span>{t('security.report.withAttacks')}</span>
          </label>
          {messages ? (
            <div className="stack-xs">
              <label className="check">
                <input type="checkbox" checked={value.links} onChange={(event) => set({ links: event.target.checked })} />
                <span>{t('security.report.withLinks')}</span>
              </label>
              <span className="hint">{t('security.report.withLinksHint', { days: REPORT_LINK_DAYS })}</span>
            </div>
          ) : null}
        </>
      ) : null}
    </fieldset>
  );
}
