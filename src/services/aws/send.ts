import { AWS_REGION, awsDomain } from '@/core/aws/places';
import { parseXml, xmlAt, xmlText } from '@/core/aws/xml';
import { omit } from '@/core/objects/omit';
import type { AwsKeys } from './sign';
import { awsQueryOf, signAws } from './sign';

export class AwsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'AwsError';
  }
}

export interface AwsCall {
  /** The first part of the address: `ecs` in `ecs.eu-central-1.amazonaws.com`. */
  host: string;
  /** The name it is signed for, when it is not the same. */
  service?: string;
  region: string;
  method?: string;
  path?: string;
  query?: Record<string, string | undefined> | URLSearchParams;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  /** Without a region in the address, as IAM has it. */
  global?: boolean;
  signal?: AbortSignal;
}

export interface AwsAnswer {
  status: number;
  headers: Headers;
  bytes: Uint8Array;
}

const THROTTLED = /Throttl|TooManyRequests|RequestLimitExceeded|SlowDown|RequestThrottled|BandwidthLimitExceeded|PriorRequestNotComplete/i;
const RETRIES = 2;

export function awsUrl(call: Pick<AwsCall, 'host' | 'region' | 'path' | 'query' | 'global'>): URL {
  if (!AWS_REGION.test(call.region)) throw new Error(`"${call.region}" is not an AWS region.`);
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(call.host)) throw new Error('The address of the AWS service is not valid.');
  const url = new URL(`https://${call.host}${call.global ? '' : `.${call.region}`}.${awsDomain(call.region)}${call.path ?? '/'}`);
  const entries = call.query instanceof URLSearchParams ? [...call.query] : Object.entries(call.query ?? {});
  for (const [name, value] of entries) if (value !== undefined) url.searchParams.append(name, value);
  url.search = awsQueryOf(url);
  return url;
}

export function awsErrorOf(status: number, headers: Headers, body: string): AwsError {
  const text = body.trim();
  if (text.startsWith('<')) {
    try {
      const xml = parseXml(text);
      const at = xmlAt(xml, 'ErrorResponse', 'Error') ?? xmlAt(xml, 'Response', 'Errors', 'Error') ?? xmlAt(xml, 'Error');
      return new AwsError(status, xmlText(at, 'Code') || `HTTP ${status}`, xmlText(at, 'Message'));
    } catch {
      return new AwsError(status, `HTTP ${status}`, text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 200));
    }
  }
  let parsed: { __type?: unknown; code?: unknown; message?: unknown; Message?: unknown } = {};
  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    parsed = {};
  }
  const type = headers.get('x-amzn-errortype') ?? (typeof parsed.__type === 'string' ? parsed.__type : typeof parsed.code === 'string' ? parsed.code : '');
  const message = parsed.message ?? parsed.Message;
  return new AwsError(status, type.split(':')[0].split('#').pop() || `HTTP ${status}`, typeof message === 'string' ? message : '');
}

export async function awsSend(keys: AwsKeys | null, call: AwsCall): Promise<AwsAnswer> {
  const url = awsUrl(call);
  const method = call.method ?? 'POST';
  for (let turn = 0; ; turn += 1) {
    const headers = keys ? omit(signAws({ method, url, headers: call.headers ?? {}, body: call.body, service: call.service ?? call.host, region: call.region, keys }), 'host') : { ...call.headers };
    const limit = AbortSignal.timeout(call.timeoutMs ?? 20_000);
    const response = await fetch(url, { method, headers, body: call.body as BodyInit | undefined, redirect: 'manual', signal: call.signal ? AbortSignal.any([limit, call.signal]) : limit });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (response.ok) return { status: response.status, headers: response.headers, bytes };
    const error = awsErrorOf(response.status, response.headers, new TextDecoder().decode(bytes));
    const again = THROTTLED.test(error.code) || response.status === 429 || (response.status >= 500 && method === 'GET');
    if (!again || turn >= RETRIES) throw error;
    await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** turn + Math.random() * 150));
  }
}
