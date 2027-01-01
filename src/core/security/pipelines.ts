import { parse, parseAllDocuments } from 'yaml';
import type { Severity } from '../rules/types';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, unreadable, worstOf } from './checks';
import { listed } from './stores';

export interface PipelineFile {
  host: 'github' | 'gitlab';
  repository: string;
  path: string;
  text: string;
}

export type PipelineCheck = 'security.pipeline.actions' | 'security.pipeline.rights' | 'security.pipeline.untrusted';

export interface PipelineHit {
  check: PipelineCheck;
  repository: string;
  path: string;
  line: number | null;
  what: string;
  severity: Severity;
}

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const OUTSIDE_TEXT = /\$\{\{[^}]*\bgithub\.(?:event\.(?:issue|pull_request|comment|review|review_comment|discussion|head_commit|commits|pages|workflow_run)\b[^}]*\b(?:title|body|message|ref|label|name|email|page_name|head_branch|default_branch)|head_ref)\b[^}]*\}\}/;
const OWN_ACTIONS = /^(actions|github)\//;
const MOVING = /^(main|master|HEAD|latest|develop|dev|~latest)$/i;
const NOT_JOBS = new Set(['stages', 'variables', 'workflow', 'include', 'default', 'image', 'services', 'cache', 'before_script', 'after_script', 'pages', 'spec']);

function lineOf(text: string, part: string): number | null {
  const at = text.indexOf(part);
  return at < 0 ? null : text.slice(0, at).split('\n').length;
}

type Add = (check: PipelineCheck, what: string, severity: Severity, part: string) => void;

function gitlabHits(text: string, add: Add): void {
  const last = parseAllDocuments(text, { logLevel: 'silent' }).at(-1);
  const body = raw(last && 'toJS' in last ? last.toJS() : null);
  const includes = Array.isArray(body.include) ? body.include : body.include === undefined ? [] : [body.include];
  for (const item of includes) {
    const entry = typeof item === 'string' ? (/^https?:\/\//.test(item) ? { remote: item } : {}) : raw(item);
    const { remote, component, project, ref } = entry as { remote?: unknown; component?: unknown; project?: unknown; ref?: unknown };
    if (typeof remote === 'string') add('security.pipeline.actions', remote, 'WARN', remote);
    if (typeof component === 'string') {
      const version = component.split('@')[1] ?? '';
      if (!/^[0-9a-f]{40}$/.test(version)) add('security.pipeline.actions', component, MOVING.test(version) || !version ? 'WARN' : 'INFO', component);
    }
    if (typeof project === 'string' && !/^[0-9a-f]{40}$/.test(String(ref ?? ''))) add('security.pipeline.actions', `${project}@${String(ref ?? 'HEAD')}`, 'INFO', project);
  }
  const images = [body.image, raw(body.default).image, ...Object.entries(body).filter(([name]) => !NOT_JOBS.has(name)).map(([, job]) => raw(job).image)];
  for (const image of new Set(images.map((item) => (typeof item === 'string' ? item : String(raw(item).name ?? ''))).filter(Boolean))) {
    const name = image.split('/').at(-1) ?? '';
    if (image.includes('$') || image.includes('@sha256:')) continue;
    if (!name.includes(':') || /:latest$/.test(name)) add('security.pipeline.actions', image, 'INFO', image);
  }
}

export function pipelineHits(file: PipelineFile): PipelineHit[] {
  const out: PipelineHit[] = [];
  const add: Add = (check, what, severity, part) => out.push({ check, repository: file.repository, path: file.path, line: lineOf(file.text, part), what, severity });
  let workflow: Raw;
  try {
    if (file.host === 'gitlab') {
      gitlabHits(file.text, add);
      return out;
    }
    workflow = raw(parse(file.text));
  } catch {
    return out;
  }
  const jobs = Object.entries(raw(workflow.jobs)).map(([name, job]) => ({ name, job: raw(job) }));
  const trigger = workflow.on ?? workflow.true;
  const events = new Set(typeof trigger === 'string' ? [trigger] : Array.isArray(trigger) ? trigger.map(String) : Object.keys(raw(trigger)));
  const outsiders = events.has('pull_request_target') || events.has('workflow_run') || events.has('issue_comment');

  for (const { job } of jobs) {
    for (const step of [job, ...list(job.steps).map(raw)]) {
      const uses = typeof step.uses === 'string' ? step.uses : '';
      if (!uses || uses.startsWith('./') || uses.startsWith('docker://')) continue;
      const [action, ref = ''] = uses.split('@');
      if (/^[0-9a-f]{40}$/.test(ref)) continue;
      if (MOVING.test(ref) || !ref) add('security.pipeline.actions', uses, 'WARN', uses);
      else if (!OWN_ACTIONS.test(action)) add('security.pipeline.actions', uses, 'INFO', uses);
    }
  }

  const wide = (value: unknown) => value === 'write-all';
  if (wide(workflow.permissions)) add('security.pipeline.rights', 'permissions: write-all', 'WARN', 'write-all');
  for (const { name, job } of jobs) if (wide(job.permissions)) add('security.pipeline.rights', `${name}: write-all`, 'WARN', 'write-all');
  if (workflow.permissions === undefined && jobs.length && jobs.some(({ job }) => job.permissions === undefined)) add('security.pipeline.rights', 'no permissions block', outsiders ? 'WARN' : 'INFO', 'jobs:');

  for (const { name, job } of jobs) {
    for (const step of list(job.steps).map(raw)) {
      const run = typeof step.run === 'string' ? step.run : typeof raw(step.with).script === 'string' ? String(raw(step.with).script) : '';
      const unsafe = OUTSIDE_TEXT.exec(run)?.[0];
      if (unsafe) add('security.pipeline.untrusted', `${name}: ${unsafe}`, 'CRIT', unsafe);
      const ref = String(raw(step.with).ref ?? '');
      if ((events.has('pull_request_target') || events.has('workflow_run')) && typeof step.uses === 'string' && /^actions\/checkout@/.test(step.uses) && /head\.(sha|ref)|head_sha|head_branch|github\.head_ref|refs\/pull\//.test(ref)) add('security.pipeline.untrusted', `${name}: ${step.uses} ref ${ref}`, 'CRIT', ref);
    }
  }
  return out;
}

export interface PipelineRead {
  repositories: number;
  files: PipelineFile[];
  errors: string[];
}

export function pipelineOutcomes(read: PipelineRead, chosen: ReadonlySet<string>): CheckOutcome[] {
  const hits = read.files.flatMap(pipelineHits);
  return (['security.pipeline.actions', 'security.pipeline.rights', 'security.pipeline.untrusted'] as const)
    .filter((key) => chosen.has(key))
    .map((key) => {
      if (!read.repositories) return skipped(key, 'noRepository');
      const files = key === 'security.pipeline.actions' ? read.files : read.files.filter((file) => file.host === 'github');
      if (!files.length) return read.errors.length ? unreadable(key, read.errors.join('; ')) : skipped(key, 'notApplicable');
      const own = hits.filter((hit) => hit.check === key);
      if (!own.length) return passed(key, { files: files.length, repositories: read.repositories });
      const places = [...new Set(own.map((hit) => `${hit.repository}/${hit.path.split('/').pop()}`))];
      return failed(key, worstOf(own.map((hit) => hit.severity)) ?? 'WARN', { count: own.length, items: listed(own.map((hit) => hit.what), 4), places: listed(places, 3), what: own[0].what }, { places: own.slice(0, 60).map((hit) => ({ repository: hit.repository, file: hit.path, line: hit.line, what: hit.what })) });
    });
}
