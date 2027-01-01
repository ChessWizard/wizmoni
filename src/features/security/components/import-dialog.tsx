'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { describeError } from '@/core/format/errors';
import { isGroup } from '@/core/resources/kinds';
import { IMPORT_BYTES, LEFT_OUT, RATINGS } from '@/core/security/imports/kinds';
import type { ImportPlace } from '@/core/security/imports/plan';
import type { ScanReportSettings } from '@/core/security/report-settings';
import { readReportSettings } from '@/core/security/scans';
import type { ImportPreview } from '@/services/security/imports';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import { Choices } from '@/shared/ui/choices';
import { FileDrop } from '@/shared/ui/file-drop';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import type { Tone } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { ReportSettingsFields } from './report-parts';
import { useDynamic } from './scan-bits';
import type { ScanResourceOption } from './scan-dialog';

const PLACES_AT_ONCE = 12;
const PROJECT = 'project';
const RATING_TONE: Record<(typeof RATINGS)[number], Tone> = { critical: 'crit', high: 'crit', medium: 'warn', low: 'info', info: 'muted' };

interface Options {
  mapping: Record<string, string | null>;
  notes: boolean;
  settle: boolean;
  report: ScanReportSettings;
}

type Answer = { preview?: ImportPreview; runId?: string; error?: string; params?: Record<string, string | number> };

async function send(projectId: string, file: File, options: Partial<Options>, mode: 'preview' | 'import'): Promise<Answer> {
  const response = await fetch(withBasePath(`/api/security/import?project=${encodeURIComponent(projectId)}${mode === 'import' ? '&mode=import' : ''}`), {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
    body: new Blob([JSON.stringify(options), '\n', file]),
  });
  const answer = (await response.json().catch(() => null)) as Answer | null;
  return answer ?? { error: `HTTP ${response.status}` };
}

function PlaceRow({ place, value, resources, onChange }: { place: ImportPlace; value: string | null | undefined; resources: readonly ScanResourceOption[]; onChange: (value: string | null | undefined) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const nameOf = (id: string | null) => (id === null ? t('security.result.project') : (resources.find((resource) => resource.id === id)?.name ?? '—'));
  const automatic = place.goesTo.map(nameOf).join(', ') || t('security.result.project');
  return (
    <li className="sec-import-place">
      <span className="grow">
        <b className="small break">{place.label || t('security.import.noPlace')}</b>
        <span className="row wrap xs muted" style={{ gap: 6 }}>
          {t('security.import.found', { count: format.number(place.findings) })}
          {place.worst ? <Chip tone={RATING_TONE[place.worst]}>{t(`security.evidence.rating.${place.worst}`)}</Chip> : null}
        </span>
      </span>
      <SelectBox
        className="select"
        aria-label={t('security.import.goesTo', { place: place.label || t('security.import.noPlace') })}
        value={value === undefined ? '' : (value ?? PROJECT)}
        onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value === PROJECT ? null : event.target.value)}
      >
        <option value="">{t('security.import.automatic', { names: automatic })}</option>
        {resources
          .filter((resource) => !isGroup(resource.kind))
          .map((resource) => (
            <option key={resource.id} value={resource.id}>
              {resource.name}
            </option>
          ))}
        <option value={PROJECT}>{t('security.result.project')}</option>
        <option value={LEFT_OUT}>{t('security.import.leaveOut')}</option>
      </SelectBox>
    </li>
  );
}

export function ImportDialog({ projectId, slug, resources, onClose }: { projectId: string; slug: string; resources: ScanResourceOption[]; onClose: () => void }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const locale = useLocale();
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [notes, setNotes] = useState(false);
  const [settle, setSettle] = useState(false);
  const [report, setReport] = useState<ScanReportSettings>({ ...readReportSettings({}), language: locale });
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const failed = (answer: Answer) => setProblem(answer.error ? say(answer.error, answer.params, answer.error) : t('form.error.invalid'));

  const pick = (picked: File) => {
    setFile(picked);
    setPreview(null);
    setProblem(null);
    if (picked.size > IMPORT_BYTES) {
      setProblem(t('security.import.error.size', { limit: IMPORT_BYTES / 1_048_576 }));
      return;
    }
    start(async () => {
      try {
        const answer = await send(projectId, picked, {}, 'preview');
        if (!answer.preview) return failed(answer);
        setPreview(answer.preview);
        setMapping(answer.preview.mapping);
      } catch (error) {
        setProblem(describeError(error));
      }
    });
  };

  const take = () => {
    if (!file) return;
    start(async () => {
      setProblem(null);
      try {
        const answer = await send(projectId, file, { mapping, notes, settle: settle && Boolean(preview?.missing), report }, 'import');
        if (!answer.runId) return failed(answer);
        onClose();
        router.push(`/p/${slug}/security/scans/${answer.runId}`);
        router.refresh();
      } catch (error) {
        setProblem(describeError(error));
      }
    });
  };

  const summary = preview?.summary;
  const places = summary?.places ?? [];
  const shown = all ? places : places.slice(0, PLACES_AT_ONCE);
  const infos = summary?.ratings.info ?? 0;
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t('security.import.title')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !preview} onClick={take}>
            <Icon name="upload" size={14} />
            {t('security.import.submit')}
          </button>
        </>
      }
    >
      <div className="form">
        <p className="small muted">{t('security.import.lede')}</p>
        <FileDrop hint={t('security.import.fileHint', { limit: IMPORT_BYTES / 1_048_576 })} file={file} onPick={pick} disabled={pending} />
        {pending && !preview ? (
          <span className="small muted row" role="status">
            <Icon name="refresh" size={13} className="spin" />
            {t('security.import.reading')}
          </span>
        ) : null}
        {summary && preview ? (
          <>
            <section className="sec-block">
              <div className="row wrap" style={{ gap: 6 }}>
                <b>{[summary.name, summary.version].filter(Boolean).join(' ') || t('security.import.table')}</b>
                {summary.at ? <span className="small muted">{format.dateTime(summary.at)}</span> : null}
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                {RATINGS.filter((rating) => summary.ratings[rating] > 0).map((rating) => (
                  <Chip key={rating} tone={RATING_TONE[rating]}>
                    {`${t(`security.evidence.rating.${rating}`)} ${format.number(summary.ratings[rating])}`}
                  </Chip>
                ))}
              </div>
              {preview.cut ? (
                <Notice tone="warn">
                  <span className="small">{t('security.import.cut', { count: format.number(preview.cut) })}</span>
                </Notice>
              ) : null}
            </section>
            {places.length ? (
              <fieldset className="sec-block">
                <legend>{t('security.import.places')}</legend>
                <span className="hint">{t('security.import.placesHint')}</span>
                <ul className="sec-targets">
                  {shown.map((place) => (
                    <PlaceRow
                      key={place.key}
                      place={place}
                      value={Object.hasOwn(mapping, place.key) ? mapping[place.key] : undefined}
                      resources={resources}
                      onChange={(value) => setMapping(Object.fromEntries([...Object.entries(mapping).filter(([key]) => key !== place.key), ...(value === undefined ? [] : [[place.key, value]])]))}
                    />
                  ))}
                </ul>
                {places.length > shown.length ? (
                  <button type="button" className="btn btn-sm btn-ghost sec-add" onClick={() => setAll(true)}>
                    {t('security.result.showRest', { count: places.length - shown.length })}
                  </button>
                ) : null}
              </fieldset>
            ) : null}
            {infos ? (
              <label className="check">
                <input type="checkbox" checked={notes} onChange={(event) => setNotes(event.target.checked)} />
                <span>{t('security.import.notes', { count: format.number(infos) })}</span>
              </label>
            ) : null}
            {preview.missing ? (
              <Choices
                name="import-missing"
                label={t('security.import.missing', { count: format.number(preview.missing) })}
                value={settle ? 'settle' : 'keep'}
                onChange={(value) => setSettle(value === 'settle')}
                options={[
                  { value: 'keep', title: t('security.import.keep'), about: t('security.import.keepHint') },
                  { value: 'settle', title: t('security.import.settle'), about: t('security.import.settleHint') },
                ]}
              />
            ) : null}
            <ReportSettingsFields value={report} messages={false} onChange={setReport} />
          </>
        ) : null}
        {problem ? (
          <div className="error-text small" role="alert">
            {problem}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
