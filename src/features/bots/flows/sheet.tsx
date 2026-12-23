'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import type { FlowForm, StepOf } from '@/core/botflow/model';
import { formJson, sheetJson, templateSheets } from '@/core/botflow/templates';
import { useTranslator } from '@/shared/i18n/provider';
import { CopyButton, Modal } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { stepName } from './bits';

export function trackingBase(base: string): string {
  return `${(base || 'https://example.com').replace(/\/+$/, '')}/api/bots/go/`;
}

function Sheet({ head, json, copy, children }: { head: ReactNode; json: string; copy: string; children?: ReactNode }) {
  const t = useTranslator();
  const [open, setOpen] = useState(false);
  return (
    <article className="bf-sheet">
      <div className="spread wrap">
        <span className="row wrap">{head}</span>
        <span className="row">
          <button type="button" className="btn btn-sm btn-ghost" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {t(open ? 'botflow.sheet.hide' : 'botflow.sheet.show')}
          </button>
          <CopyButton text={json} label={copy} />
        </span>
      </div>
      {children}
      {open ? <pre className="code bf-raw">{json}</pre> : null}
    </article>
  );
}

export function TemplateSheets({ open, form, base, onClose }: { open: boolean; form: FlowForm; base: string; onClose: () => void }) {
  const t = useTranslator();
  const sheets = open ? templateSheets(form.definition, trackingBase(base)) : [];
  const forms = open ? form.definition.steps.filter((step): step is StepOf<'form'> => step.kind === 'form' && step.mode === 'native' && step.screens.some((screen) => screen.fields.length > 0)) : [];
  const words = { choice: t('botflow.sheet.word.choice'), answer: t('botflow.sheet.word.answer'), next: t('botflow.sheet.word.next'), done: t('botflow.sheet.word.done') };
  return (
    <Modal open={open} onClose={onClose} title={t('botflow.sheet.title')} size="lg">
      <div className="stack">
        <p className="small muted">{t('botflow.sheet.lede')}</p>
        {!sheets.length && !forms.length ? <Notice>{t('botflow.sheet.none')}</Notice> : null}
        {sheets.map((sheet) => (
          <Sheet
            key={`${sheet.name}:${sheet.language}`}
            json={sheetJson(sheet)}
            copy={t('botflow.sheet.copy')}
            head={
              <>
                <b className="mono">{sheet.name}</b>
                <Chip>{sheet.language}</Chip>
                <Chip tone="info">{t(`botflow.category.${sheet.category.toLowerCase() as 'utility' | 'marketing' | 'authentication'}`)}</Chip>
              </>
            }
          >
            {sheet.files.length ? (
              <div className="small">
                <span className="muted">{t('botflow.sheet.files')}</span>
                <ul className="bf-files">
                  {sheet.files.map((file, index) => (
                    <li key={index} className="mono xs">
                      {file}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Sheet>
        ))}
        {forms.map((step) => (
          <Sheet
            key={step.id}
            json={JSON.stringify(formJson(step, words), null, 2)}
            copy={t('botflow.sheet.copyForm')}
            head={
              <>
                <b>{stepName(step, t)}</b>
                <Chip tone="accent">{t('botflow.sheet.formChip')}</Chip>
              </>
            }
          >
            <p className="small muted">{t('botflow.sheet.formText')}</p>
          </Sheet>
        ))}
      </div>
    </Modal>
  );
}
