import type { Connection, Integration, NoteId, Step, Told, ToldStep } from '@/core/sdk/integrate';
import { OWN_DESIGNS, PLACEHOLDERS, WITHOUT_BUNDLER, pageIntegration, readmeOf, serverIntegration, sessionOnly, sessionUrlOf } from '@/core/sdk/integrate';
import type { HeadlessPart, SdkOperation, ServerPart, WidgetPart } from '@/core/sdk/manifest';
import type { ToldRequest } from '@/core/sdk/protocol';
import { writeZip } from '@/core/sdk/zip';
import type { KeysInHand, Needs, Readiness } from '@/core/sdk/ready';
import type { Settings } from '@/core/sdk/settings';
import type { Target } from '@/core/sdk/setup';
import type { Translator } from '@/shared/i18n/translate';
import type { OpenedSdk } from './load';
import { loadScripts } from './load';

export interface PageUse {
  kind: 'page';
  part: WidgetPart | HeadlessPart;
  settings: Settings;
  pictures?: readonly string[];
  design: { code: string; react: string | null; css: string; place: 'part' | 'page' } | null;
}

export interface CallUse {
  kind: 'call';
  part: ServerPart;
  operation: SdkOperation;
  values: Settings;
  told: ToldRequest | null;
}

/** What somebody made in the studio and now takes home. */
export type Use = PageUse | CallUse;

const SESSIONS = 'sessions.create';

/** The address of a site that says who is signed in, instead of a single call. */
export const isAddress = (use: Use, target: Target): boolean => use.kind === 'call' && use.operation.id === SESSIONS && target.session !== null && target.session !== 'wordpress';
export const canBeAddress = (use: Use): boolean => use.kind === 'call' && use.operation.id === SESSIONS;

export const pageOf = (use: PageUse, target: Target): Target['page'] => (use.part.kind === 'headless' && !OWN_DESIGNS.includes(target.page) ? 'html' : target.page);

export function needsOf(use: Use, target: Target): Needs {
  if (use.kind === 'page') return { page: true, scopes: target.session ? ['sessions:write'] : null };
  return { page: use.operation.id === SESSIONS, scopes: use.operation.scopes };
}

export function connectionOf(ready: Readiness | null, keys: KeysInHand): Connection {
  const rows = ready?.subject?.pageKeys ?? [];
  return { apiUrl: ready?.api.apiUrl ?? PLACEHOLDERS.apiUrl, bot: ready?.bot?.id ?? PLACEHOLDERS.bot, publishableKey: (rows.find((row) => row.id === keys.pageKeyId) ?? rows[0])?.value ?? PLACEHOLDERS.publishableKey };
}

export const isOnNpm = ({ choice }: OpenedSdk): boolean => choice.origin === 'published';

export function integrationOf(sdk: OpenedSdk, use: Use, target: Target, connection: Connection, secretKey: string | null): Integration {
  const isPublished = isOnNpm(sdk);
  const pinned = !isPublished || target.pinned;
  const source = isPublished ? target.source : 'file';
  const { manifest } = sdk;
  const shared = { manifest, typed: target.typed, manager: target.manager, pinned, connection, secretKey };
  if (use.kind === 'call') {
    const { part, operation, values, told } = use;
    return isAddress(use, target) && target.session ? sessionOnly({ ...shared, server: target.session }) : serverIntegration({ ...shared, part, technology: target.server, operation, values, told });
  }
  const technology = pageOf(use, target);
  const made = pageIntegration({ ...shared, part: use.part, technology, source, integrity: pinned ? sdk.integrity : null, settings: use.settings, pictures: use.pictures, design: use.design, session: target.session });
  const isAlwaysNew = !pinned && source === 'cdn' && WITHOUT_BUNDLER.includes(technology);
  return { ...made, notes: [...(made.notes ?? []), ...(isPublished ? [] : ['unpublished' as const]), ...(isAlwaysNew ? ['newest' as const] : [])] };
}

export const noteText = (t: Translator, note: NoteId, version: string): string => t(`sdk.note.${note}`, { version });

export function toldStep(t: Translator, step: Step, { version, session }: { version: string; session: Target['session'] }): ToldStep {
  const params = { version, file: step.files?.[0] ?? step.code?.name ?? '', url: sessionUrlOf(session) };
  const body = [t(`sdk.step.${step.id}.body`, params), step.holdsScript ? t('sdk.step.holdsScript') : ''].filter(Boolean).join(' ');
  return { title: t(`sdk.step.${step.id}`), body, files: step.files, code: step.code };
}

export function toldOf(t: Translator, { integration, title, intro, version, session }: { integration: Integration; title: string; intro: string; version: string; session: Target['session'] }): Told {
  return { title, intro, steps: integration.steps.map((step) => toldStep(t, step, { version, session })), notes: (integration.notes ?? []).map((note) => noteText(t, note, version)) };
}

/** Everything in one ZIP: the files under their paths, the script of this version where a page serves it itself, and the steps to read. */
export async function packedFiles(sdk: OpenedSdk, { files }: Integration, told: Told): Promise<Uint8Array<ArrayBuffer>> {
  const script = files.some((file) => file.about === 'script') ? (await loadScripts(sdk)).chat : '';
  return writeZip([...files.map((file) => ({ path: file.path, content: file.about === 'script' ? script : file.code })), { path: 'README.md', content: readmeOf(told) }]);
}
