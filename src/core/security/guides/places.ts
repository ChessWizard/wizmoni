import { cloudRestart } from './clouds';
import type { GuideCode, GuideEngine, GuideSubject } from './model';
import { GUIDE_ENGINES, code, indent, options, quoted, shell, slug } from './model';

export type EngineText = Partial<Record<GuideEngine, string>>;

const LANG: Record<GuideEngine, string> = { nginx: 'nginx', apache: 'apache', caddy: 'caddy', traefik: 'yaml', haproxy: 'haproxy', envoy: 'yaml' };

/** The lines for the proxy in front of the resource; when nobody knows which one that is, one set for each to choose from. */
export function engineCodes(subject: GuideSubject, text: EngineText): GuideCode[] {
  const known = subject.fronts.filter((engine) => text[engine]);
  const engines = known.length ? known : subject.kind === 'proxy' && subject.fronts.length ? [] : GUIDE_ENGINES.filter((engine) => text[engine]);
  return options(engines.map((engine) => code(engine, LANG[engine], text[engine] ?? '')), 'proxy');
}

const TEST: Record<GuideEngine, { test: string; reload: string }> = {
  nginx: { test: 'nginx -t', reload: 'nginx -s reload' },
  apache: { test: 'apachectl configtest', reload: 'apachectl graceful' },
  caddy: { test: 'caddy validate --config /etc/caddy/Caddyfile', reload: 'caddy reload --config /etc/caddy/Caddyfile' },
  traefik: { test: '', reload: '' },
  haproxy: { test: 'haproxy -c -f /etc/haproxy/haproxy.cfg', reload: 'systemctl reload haproxy' },
  envoy: { test: 'envoy --mode validate -c /etc/envoy/envoy.yaml', reload: 'systemctl restart envoy' },
};

const OFFICIAL_HAPROXY = '/usr/local/etc/haproxy/haproxy.cfg';

export function reloadCodes(subject: GuideSubject): GuideCode[] {
  const engine = subject.kind === 'proxy' ? subject.fronts[0] : subject.fronts.length === 1 ? subject.fronts[0] : undefined;
  if (!engine) return [];
  const { test, reload } = TEST[engine];
  const own = subject.kind === 'proxy' ? subject.host : { type: 'none' as const };
  if (own.type === 'docker' && !own.unit) {
    const name = containerName(subject);
    if (engine === 'traefik') return [];
    if (engine === 'haproxy') return [shell(`docker exec ${name} haproxy -c -f ${OFFICIAL_HAPROXY}\ndocker kill --signal HUP ${name}`)];
    if (engine === 'apache') return [shell(`docker exec ${name} httpd -t\ndocker exec ${name} httpd -k graceful`)];
    if (engine === 'envoy') return [shell(`docker exec ${name} ${test}\ndocker restart ${name}`)];
    return [shell(`docker exec ${name} ${test}\ndocker exec ${name} ${reload}`)];
  }
  if (own.type === 'kubernetes') return [shell(`kubectl -n ${quoted(own.namespace)} rollout restart ${own.workload}/${quoted(own.name || 'YOUR_WORKLOAD')}\nkubectl -n ${quoted(own.namespace)} rollout status ${own.workload}/${quoted(own.name || 'YOUR_WORKLOAD')}`)];
  const cloud = subject.kind === 'proxy' ? cloudRestart(subject) : null;
  if (cloud) return cloud;
  if (!test) return [];
  return [shell(`sudo ${test}\nsudo ${reload}`)];
}

/** Starts a server again so that it reads its files, the way the resource runs. */
export function restart(subject: GuideSubject, unit: string): GuideCode[] {
  const { host } = subject;
  const cloud = cloudRestart(subject);
  if (cloud) return cloud;
  if (host.type === 'docker') return [shell(host.unit ? `sudo systemctl restart ${quoted(host.container || unit)}` : `docker restart ${containerName(subject)}`)];
  if (host.type === 'kubernetes') return [shell(`${kubectl(subject)} rollout restart ${host.workload}/${quoted(host.name || 'YOUR_WORKLOAD')}`)];
  return [shell(`sudo systemctl restart ${unit}`)];
}

export function containerName(subject: GuideSubject): string {
  const { host } = subject;
  if (host.type !== 'docker') return quoted(slug(subject.name));
  return quoted(host.container || (host.composeProject && host.composeService ? `${host.composeProject}-${host.composeService}-1` : host.composeService) || slug(subject.name));
}

export function serviceName(subject: GuideSubject): string {
  const { host } = subject;
  return host.type === 'docker' ? host.composeService || host.container || slug(subject.name) : slug(subject.name);
}

export function compose(subject: GuideSubject, lines: string, after = ''): GuideCode {
  return code('compose', 'yaml', `services:\n  ${serviceName(subject)}:\n${indent(lines, 4)}${after ? `\n${after}` : ''}`);
}

export const composeUp = (subject: GuideSubject): GuideCode => shell(`docker compose up -d ${quoted(serviceName(subject))}`);

const API_VERSION: Record<string, string> = { deployment: 'apps/v1', statefulset: 'apps/v1', cronjob: 'batch/v1' };
const KIND: Record<string, string> = { deployment: 'Deployment', statefulset: 'StatefulSet', cronjob: 'CronJob' };

export function workloadPatch(subject: GuideSubject, lines: { pod?: string; container?: string }): { change: GuideCode; apply: GuideCode } {
  const { host } = subject;
  const target = host.type === 'kubernetes' ? host : { namespace: 'default', workload: 'deployment' as const, name: '', container: '' };
  const name = target.name || 'YOUR_WORKLOAD';
  const container = target.container || target.name || 'YOUR_CONTAINER';
  const pod = [lines.pod ?? '', lines.container ? `containers:\n  - name: ${container}\n${indent(lines.container, 4)}` : ''].filter(Boolean).join('\n');
  const template = `template:\n  spec:\n${indent(pod, 4)}`;
  const spec = target.workload === 'cronjob' ? `spec:\n  jobTemplate:\n    spec:\n${indent(template, 6)}` : `spec:\n${indent(template, 2)}`;
  return {
    change: code('patch', 'yaml', `apiVersion: ${API_VERSION[target.workload]}\nkind: ${KIND[target.workload]}\nmetadata:\n  name: ${name}\n  namespace: ${target.namespace}\n${spec}`),
    apply: shell(`kubectl -n ${quoted(target.namespace)} patch ${target.workload} ${quoted(name)} --patch-file fix.yaml${target.workload === 'cronjob' ? '' : `\nkubectl -n ${quoted(target.namespace)} rollout status ${target.workload}/${quoted(name)}`}`),
  };
}

export function kubectl(subject: GuideSubject): string {
  return `kubectl -n ${quoted(subject.host.type === 'kubernetes' ? subject.host.namespace : 'default')}`;
}

export function onKubernetes(subject: GuideSubject): boolean {
  return subject.host.type === 'kubernetes';
}

export const firewall = (port: string): string => `sudo ufw allow from YOUR_ADDRESS to any port ${port} proto tcp\nsudo ufw deny ${port}/tcp`;

export function vmFlags(subject: GuideSubject): string {
  const { host } = subject;
  return host.type === 'gce' ? ` --project=${quoted(host.project || 'YOUR_PROJECT')} --zone=${quoted(host.zone || 'YOUR_ZONE')}` : ' --project=YOUR_PROJECT --zone=YOUR_ZONE';
}

export function runFlags(subject: GuideSubject): { service: string; flags: string; group: 'services' | 'worker-pools' | 'jobs' } | null {
  const { host } = subject;
  if (host.type !== 'cloud_run_service' && host.type !== 'cloud_run_worker_pool' && host.type !== 'cloud_run_job') return null;
  return {
    service: quoted(host.name || 'YOUR_SERVICE'),
    flags: `--project=${quoted(host.project || 'YOUR_PROJECT')} --region=${quoted(host.region || 'YOUR_REGION')}`,
    group: host.type === 'cloud_run_service' ? 'services' : host.type === 'cloud_run_job' ? 'jobs' : 'worker-pools',
  };
}
