'use client';

import { useMemo, useState } from 'react';
import { guessType, valueWarnings } from '@/core/environments/classify';
import { parseEnv } from '@/core/environments/dotenv';
import type { EntryType } from '@/core/environments/model';
import { ENTRY_TYPES, kindOf } from '@/core/environments/model';
import type { EnvironmentView, EnvironmentsData } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { Flash } from './env-bits';
import { ApprovalFields, ErrorLine, SubmitButton, useChange } from './env-bits';

const MAX_FILE = 1024 * 1024;

export function ImportDialog({ data, environment, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [text, setText] = useState('');
  const [types, setTypes] = useState<Record<string, EntryType>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [overwrite, setOverwrite] = useState(false);
  const change = useChange(data, environment, onDone);
  const parsed = useMemo(() => parseEnv(text), [text]);
  const known = new Set(environment.entries.map((entry) => entry.key));
  const allowed = (type: EntryType) => (kindOf(type) === 'secret' ? data.rights.secretsOperate : data.rights.operate);
  const rows = parsed.pairs.map((pair) => {
    const type = types[pair.key] ?? guessType(pair.key, pair.value);
    return { ...pair, type, exists: known.has(pair.key), on: !skipped[pair.key] && allowed(type), warnings: valueWarnings({ key: pair.key, type, kind: kindOf(type), value: pair.value }, environment.stage) };
  });
  const chosen = rows.filter((row) => row.on);
  const conflicts = chosen.filter((row) => row.exists).length;
  const effective = overwrite ? chosen.length : chosen.length - conflicts;
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('env.import.title', { name: environment.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <SubmitButton pending={change.pending} disabled={!effective} asks={change.asks} icon="upload" onClick={() => change.run({ op: 'import', input: { overwrite, entries: chosen.map((row) => ({ key: row.key, type: row.type, value: row.value })) } })}>
            {t('env.import.submit', { count: effective })}
          </SubmitButton>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('env.import.lede')}</p>
        <div className="row wrap">
          <label className="btn btn-sm">
            <Icon name="upload" size={14} />
            {t('env.import.file')}
            <input
              type="file"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file && file.size <= MAX_FILE) void file.text().then(setText);
                event.target.value = '';
              }}
            />
          </label>
          {text ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setText('')}>
              {t('env.import.clear')}
            </button>
          ) : null}
        </div>
        {!parsed.pairs.length ? <textarea className="textarea" rows={8} value={text} spellCheck={false} autoComplete="off" autoFocus placeholder={'LOG_LEVEL=info\nDATABASE_URL=postgres://…'} aria-label={t('env.import.text')} onChange={(event) => setText(event.target.value)} /> : null}
        {parsed.invalid.length ? <p className="error-text xs">{t('env.import.invalid', { lines: parsed.invalid.slice(0, 10).join(', ') })}</p> : null}
        {rows.length ? (
          <>
            <ul className="env-import">
              {rows.map((row) => (
                <li key={row.key} className={cn(!row.on && 'is-off')}>
                  <input type="checkbox" checked={row.on} disabled={!allowed(row.type)} aria-label={row.key} onChange={(event) => setSkipped((current) => ({ ...current, [row.key]: !event.target.checked }))} />
                  <span className="env-import-text">
                    <span className="mono small break">{row.key}</span>
                    <span className="mono xs muted trunc">{kindOf(row.type) === 'secret' ? '••••••••' : row.value || t('env.value.empty')}</span>
                  </span>
                  <span className="row wrap env-import-chips">
                    {row.exists ? <Chip tone={overwrite ? 'warn' : 'muted'}>{overwrite ? t('env.import.replaces') : t('env.import.keeps')}</Chip> : null}
                    {row.warnings.map((warning) => (
                      <Chip key={warning} tone="warn" title={t(`env.warn.${warning}Hint`)}>
                        {t(`env.warn.${warning}`)}
                      </Chip>
                    ))}
                  </span>
                  <SelectBox className="select select-sm" aria-label={t('env.entry.type')} value={row.type} onChange={(event) => setTypes((current) => ({ ...current, [row.key]: event.target.value as EntryType }))}>
                    {ENTRY_TYPES.map((type) => (
                      <option key={type} value={type} disabled={!allowed(type)}>
                        {t(`env.type.${type}`)}
                      </option>
                    ))}
                  </SelectBox>
                </li>
              ))}
            </ul>
            {conflicts ? (
              <label className="check">
                <input type="checkbox" checked={overwrite} onChange={(event) => setOverwrite(event.target.checked)} />
                {t('env.import.overwrite', { count: conflicts })}
              </label>
            ) : null}
          </>
        ) : null}
        <ApprovalFields environment={environment} owner={data.rights.owner} value={change.options} onChange={change.setOptions} />
        <ErrorLine {...(change.failure ?? { error: null })} />
      </div>
    </Modal>
  );
}
