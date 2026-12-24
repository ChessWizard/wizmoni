'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { z } from 'zod';
import { distinctOptions } from '@/core/botflow/edit';
import { MAX_FLOWS, flowFormSchema } from '@/core/botflow/model';
import type { FlowForm, FlowView } from '@/core/botflow/model';
import { relink } from '@/core/botflow/plan';
import { STARTERS, blankFlow, starterFlow } from '@/core/botflow/starters';
import type { Starter } from '@/core/botflow/starters';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { createFlowsAction } from '../flow-actions';
import type { FlowSource } from '../flow-actions';
import { errorText } from './bits';

const STARTER_ICON: Record<Starter, IconName> = { menu: 'list', lead: 'users', order: 'bag', booking: 'calendar', survey: 'star', verify: 'lock' };

export const FLOW_FILE = 'wizmoni-flow';
const MAX_FILE_BYTES = 3_500_000;

const fileSchema = z.object({ kind: z.literal(FLOW_FILE), flows: z.array(flowFormSchema).min(1).max(MAX_FLOWS) });

export function flowFile(flows: readonly FlowView[]): string {
  const ids = new Map(flows.map((flow, index) => [flow.id, `#${index + 1}`]));
  const content = { kind: FLOW_FILE, version: 1, flows: flows.map((flow) => ({ name: flow.name, description: flow.description ?? '', definition: relink(flow.definition, ids) })) };
  const text = JSON.stringify(content, null, 2);
  return fitsFlowFile(text) ? text : JSON.stringify(content);
}

export function fitsFlowFile(text: string): boolean {
  return new Blob([text]).size <= MAX_FILE_BYTES;
}

export function readFlowFile(text: string): FlowForm[] | null {
  try {
    const parsed = fileSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.flows.map((flow) => ({ ...flow, definition: { ...flow.definition, steps: flow.definition.steps.map(distinctOptions) } })) : null;
  } catch {
    return null;
  }
}

export function NewFlow({ open, botId, locale, onClaude, onClose, onAdded }: { open: boolean; botId: string; locale: Locale; onClaude: () => void; onClose: () => void; onAdded: (count: number) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const say = (key: string) => translateDynamic(locale, key, undefined, key);

  const create = (key: string, source: FlowSource, flows: FlowForm[]) => {
    setBusy(key);
    start(async () => {
      setError(null);
      const made = await createFlowsAction(botId, { source, flows });
      if ('error' in made) {
        setError(errorText(t, made.error));
        return;
      }
      if (made.ids.length === 1) router.push(`/bots/${botId}/flows/${made.ids[0]}`);
      else {
        onClose();
        onAdded(made.ids.length);
      }
    });
  };

  const load = async (file: File | undefined) => {
    if (!file) return;
    const flows = file.size <= MAX_FILE_BYTES ? readFlowFile(await file.text()) : null;
    if (input.current) input.current.value = '';
    if (flows) create('import', 'import', flows);
    else setError(t('botflow.new.badFile'));
  };

  const spin = (key: string, icon: IconName) => <Icon name={pending && busy === key ? 'refresh' : icon} size={18} className={pending && busy === key ? 'spin' : undefined} />;

  return (
    <Modal open={open} onClose={onClose} title={t('botflow.new.title')} size="lg">
      <div className="stack">
        <button type="button" className="bf-new is-claude" disabled={pending} onClick={onClaude}>
          <span className="bf-new-icon">
            <Icon name="assistant" size={18} />
          </span>
          <span>
            <strong>{t('botflow.new.claude')}</strong>
            <small>{t('botflow.new.claudeText')}</small>
          </span>
          <Icon name="chevron" size={15} />
        </button>
        <h4 className="bf-picker-title">{t('botflow.new.ready')}</h4>
        <div className="bf-news">
          {STARTERS.map((starter) => (
            <button key={starter} type="button" className="bf-new" disabled={pending} onClick={() => create(starter, 'starter', [starterFlow(starter, say)])}>
              <span className="bf-new-icon">{spin(starter, STARTER_ICON[starter])}</span>
              <span>
                <strong>{say(`botflow.starter.${starter}.name`)}</strong>
                <small>{say(`botflow.starter.${starter}.about`)}</small>
              </span>
            </button>
          ))}
        </div>
        <h4 className="bf-picker-title">{t('botflow.new.other')}</h4>
        <div className="bf-news">
          <button type="button" className="bf-new" disabled={pending} onClick={() => create('blank', 'blank', [blankFlow(say)])}>
            <span className="bf-new-icon">{spin('blank', 'plus')}</span>
            <span>
              <strong>{t('botflow.new.blank')}</strong>
              <small>{t('botflow.new.blankText')}</small>
            </span>
          </button>
          <button type="button" className="bf-new" disabled={pending} onClick={() => input.current?.click()}>
            <span className="bf-new-icon">{spin('import', 'upload')}</span>
            <span>
              <strong>{t('botflow.new.import')}</strong>
              <small>{t('botflow.new.importText')}</small>
            </span>
          </button>
          <input ref={input} type="file" accept="application/json,.json" hidden onChange={(event) => void load(event.target.files?.[0])} />
        </div>
        {error ? <p className="error-text small">{error}</p> : null}
      </div>
    </Modal>
  );
}
