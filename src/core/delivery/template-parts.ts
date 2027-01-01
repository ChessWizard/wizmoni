import type { HostTarget } from '@/core/hosts/target';

export interface TemplateNeed {
  name: string;
  kind: 'secret' | 'variable';
}

export interface TemplateInput {
  name: string;
  branch: string;
  host: HostTarget;
}

export function slugOf(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'deploy';
}

export function quote(value: string): string {
  return /^[A-Za-z0-9._/-]+$/.test(value) ? value : JSON.stringify(value);
}

export function header(name: string, branch: string, extra: string[] = []): string[] {
  return [
    `name: ${quote(name)}`,
    '',
    'on:',
    '  push:',
    `    branches: [${quote(branch)}]`,
    '  workflow_dispatch:',
    '',
    'permissions:',
    '  contents: read',
    ...extra,
    '',
    'concurrency:',
    `  group: ${quote(`deploy-${slugOf(name)}`)}`,
    '  cancel-in-progress: false',
    '',
  ];
}
