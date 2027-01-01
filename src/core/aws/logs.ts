import type { LogEntry, LogLevel } from '../logs/query';
import { levelOfText } from '../logs/query';
import type { EcsContainerDefinition } from './ecs';
import { awsConsole } from './places';

/** A log group and the streams of it that belong to one resource. */
export interface LogSource {
  region: string;
  group: string;
  prefix?: string;
  streams?: string[];
  /** How the lines are named when their stream says nothing better. */
  label?: string;
}

export interface CloudWatchEvent {
  logStreamName?: string;
  timestamp?: number;
  message?: string;
}

/**
 * CloudWatch compares letter by letter, so the words are looked for as they were typed, in
 * small letters, in capitals and with a capital first letter.
 */
export function wordsPattern(text: string): string | undefined {
  const words = text.trim();
  if (!words) return undefined;
  const lower = words.toLowerCase();
  const forms = [...new Set([words, lower, words.toUpperCase(), lower.charAt(0).toUpperCase() + lower.slice(1)])];
  const quoted = forms.map((form) => `"${form.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
  return quoted.length === 1 ? quoted[0] : quoted.map((form) => `?${form}`).join(' ');
}

/** Where a container of ECS writes: only the `awslogs` driver ends in CloudWatch. */
export function containerLogs(container: EcsContainerDefinition, region: string): LogSource | null {
  const { logDriver, options = {} } = container.logConfiguration ?? {};
  const group = options['awslogs-group'];
  if (logDriver !== 'awslogs' || !group) return null;
  const prefix = options['awslogs-stream-prefix'];
  return { region: options['awslogs-region'] || region, group, label: container.name, ...(prefix ? { prefix: `${prefix}/${container.name}/` } : {}) };
}

/** `web/app/1f3c…` is a task, `2026/12/30/[7]9a…` a version of a function; other streams are named by themselves. */
export function streamSource(stream: string, source: Pick<LogSource, 'prefix' | 'label'>): string {
  const version = /^\d{4}\/\d{2}\/\d{2}\/(?:[^[]*)\[([^\]]+)\]/.exec(stream);
  if (version) return version[1];
  if (source.prefix?.endsWith('/') && stream.startsWith(source.prefix)) return stream.slice(source.prefix.length).slice(0, 12);
  return stream || source.label || '';
}

const MESSAGE_FIELDS = ['message', 'msg', 'Message', 'log', 'event', 'error'] as const;

function fromJson(text: string): { text: string; fields: Record<string, unknown> } | null {
  if (!text.startsWith('{')) return null;
  try {
    const fields = JSON.parse(text) as Record<string, unknown>;
    const name = MESSAGE_FIELDS.find((field) => typeof fields[field] === 'string' && fields[field]);
    return { text: name ? String(fields[name]) : text, fields };
  } catch {
    return null;
  }
}

export function cloudWatchEntry(event: CloudWatchEvent, source: LogSource): LogEntry {
  const raw = (event.message ?? '').replace(/\s+$/, '');
  const json = fromJson(raw);
  const lambdaNoise = /^(?:START|END) RequestId: /.test(raw);
  const level: LogLevel = lambdaNoise ? 'debug' : /^\S+Z?\s+\S+\s+Task timed out after|^\[ERROR\]|^Runtime exited/.test(raw) ? 'error' : levelOfText(raw);
  return {
    at: event.timestamp ?? 0,
    level,
    text: json?.text ?? raw,
    source: streamSource(event.logStreamName ?? '', source),
    fields: { group: source.group, stream: event.logStreamName, ...(source.label ? { container: source.label } : {}), ...(json ? { jsonPayload: json.fields } : {}) },
  };
}

/** Values in the address of the CloudWatch console are escaped twice, with `$` instead of `%`. */
const consoleValue = (value: string): string => encodeURIComponent(encodeURIComponent(value)).replace(/%/g, '$');

export function cloudWatchConsoleUrl(source: LogSource, pattern: string | undefined, from: number, to: number): string {
  const query = [`start$3D${from}`, `end$3D${to}`, ...(pattern ? [`filterPattern$3D${consoleValue(pattern)}`] : [])].join('$26');
  return awsConsole(source.region, `cloudwatch/home?region=${encodeURIComponent(source.region)}#logsV2:log-groups/log-group/${consoleValue(source.group)}/log-events$3F${query}`);
}
