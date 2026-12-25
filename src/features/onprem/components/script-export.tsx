'use client';

import { useState } from 'react';
import { can } from '@/core/onprem/access';
import type { ChosenPlace, PlaceDraft } from '@/core/onprem/tool';
import { baseName, carriedCommand, checkDraft, draftOf, fetchCommand, isOlderScript, likelyPlace, pasteCommand, placesItself, scriptPath, scriptUrl } from '@/core/onprem/tool';
import type { ScriptText } from '@/services/onprem/tool';
import type { InstallationView, OnpremView, ServerView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { scriptTextAction } from '../actions';
import { DownloadButton, Problem, useRun } from './onprem-bits';
import { PlaceFields } from './place-fields';

type Way = 'fetch' | 'file' | 'paste';

export interface PlaceEditor {
  draft: PlaceDraft;
  setDraft: (draft: PlaceDraft) => void;
  place: ChosenPlace | null;
  wrong: (keyof PlaceDraft)[];
}

export function usePlaceEditor(installation: InstallationView, server: ServerView | null): PlaceEditor {
  const [draft, setDraft] = useState<PlaceDraft>(() => {
    const others = installation.servers.filter((item) => item.id !== server?.id).map((item) => item.facts);
    return draftOf({ ...likelyPlace(installation.place, server?.facts ?? null, others), services: server?.facts.tool ? [] : installation.place.services });
  });
  return { draft, setDraft, ...checkDraft(installation.product.slug, draft) };
}

function Ways({ data, installation, place, script }: { data: OnpremView; installation: InstallationView; place: ChosenPlace; script: { sha256: string; version: string; size: number } }) {
  const t = useTranslator();
  const format = useFormat();
  const reach = can(installation.access, 'reports') ? data.address : null;
  const [way, setWay] = useState<Way>(reach ? 'fetch' : 'file');
  const [body, setBody] = useState<ScriptText | null>(null);
  const { pending, failure, run } = useRun();
  const name = baseName(place.script);
  const ways: Way[] = reach ? ['fetch', 'file', 'paste'] : ['file', 'paste'];
  const choose = (next: Way) => {
    setWay(next);
    if (next === 'paste' && !body && !pending) run(() => scriptTextAction(data.project.id), setBody);
  };
  return (
    <div className="stack op-ways">
      <div className="field">
        <span className="label">{t('onprem.script.way')}</span>
        <Segmented value={way} onChange={choose} options={ways.map((value) => ({ value, label: t(`onprem.script.way.${value}`) }))} />
      </div>
      {way === 'fetch' && reach ? (
        <>
          <p className="small muted">{t('onprem.script.fetch')}</p>
          <CommandBlock command={fetchCommand(scriptUrl(reach, 'server', name), script.sha256, place)} />
        </>
      ) : null}
      {way === 'file' ? (
        <>
          <p className="small muted">{t('onprem.script.file')}</p>
          <DownloadButton path={`/api/onprem/tool/server/${encodeURIComponent(name)}`} name={name} primary>
            {t('onprem.script.download', { name })}
          </DownloadButton>
          <p className="small muted">{t('onprem.script.carried')}</p>
          <CommandBlock command={carriedCommand(script.sha256, place)} />
        </>
      ) : null}
      {way === 'paste' ? (
        <>
          {pending ? (
            <p className="row small muted">
              <Icon name="refresh" size={14} className="spin" />
              {t('onprem.script.pasteWait')}
            </p>
          ) : null}
          {body ? (
            <>
              <p className="small muted">{t('onprem.script.paste', { size: format.bytes(pasteCommand(body.packed, body.sha256, place).length) })}</p>
              <div>
                <CopyButton text={pasteCommand(body.packed, body.sha256, place)} label={t('onprem.script.copyCommand')} primary />
              </div>
              <details className="env-details">
                <summary>{t('onprem.script.byHand')}</summary>
                <div className="stack">
                  <p className="small muted">{t('onprem.script.byHandBody', { name })}</p>
                  <div>
                    <CopyButton text={body.text} label={t('onprem.script.copyText')} />
                  </div>
                  <CommandBlock command={carriedCommand(body.sha256, place)} />
                </div>
              </details>
            </>
          ) : null}
          <Problem failure={failure} />
        </>
      ) : null}
      <p className="xs muted">
        {t('onprem.script.sum', { version: script.version })} <span className="mono break">{script.sha256}</span>
      </p>
      <p className="xs muted">{t('onprem.script.safe')}</p>
    </div>
  );
}

export function ScriptExport({ data, installation, server, editor, connecting = false }: { data: OnpremView; installation: InstallationView; server: ServerView | null; editor: PlaceEditor; connecting?: boolean }) {
  const t = useTranslator();
  const { script } = data;
  if (!script) return <Problem failure={{ error: 'onprem.error.toolMissing' }} />;
  const facts = server?.facts ?? null;
  return (
    <div className="stack">
      {facts?.tool ? (
        <Notice tone={placesItself(facts.tool) ? 'info' : 'warn'}>
          {placesItself(facts.tool) ? t(isOlderScript(facts, script.version) ? 'onprem.script.thereOlder' : 'onprem.script.there', { path: scriptPath({ folder: facts.folder || null, script: facts.file }), version: facts.tool }) : t('onprem.script.thereFormer', { version: facts.tool })}
        </Notice>
      ) : null}
      <PlaceFields id="op-place" slug={installation.product.slug} draft={editor.draft} wrong={editor.wrong} services={!connecting ? 'none' : facts?.tool ? 'kept' : 'new'} onChange={editor.setDraft} />
      {editor.place ? <Ways data={data} installation={installation} place={editor.place} script={script} /> : <p className="small muted">{t('onprem.script.invalid')}</p>}
    </div>
  );
}

export function ScriptDialog({ data, installation, server, onClose }: { data: OnpremView; installation: InstallationView; server: ServerView | null; onClose: () => void }) {
  const t = useTranslator();
  const editor = usePlaceEditor(installation, server);
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={server ? t('onprem.script.titleFor', { server: server.name }) : t('onprem.script.title')}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t('common.close')}
        </button>
      }
    >
      <div className="stack">
        <p className="small">{t('onprem.script.about')}</p>
        <ScriptExport data={data} installation={installation} server={server} editor={editor} />
        <p className="small">{t(server?.facts.tool ? 'onprem.script.after' : can(installation.access, 'reports') ? 'onprem.script.next' : 'onprem.script.nextHand')}</p>
      </div>
    </Modal>
  );
}
