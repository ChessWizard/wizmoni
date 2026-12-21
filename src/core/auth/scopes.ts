import type { AccessScope } from '@/core/bots/model';
import type { Access } from './claims';
import { permits } from './claims';

export function scopesOfAccess(access: Access): Set<AccessScope> {
  const scopes = new Set<AccessScope>();
  const view = (area: Parameters<typeof permits>[1]) => permits(access, area, 'view');
  if (view('reliability')) scopes.add('status');
  if (view('help')) scopes.add('help');
  if (view('resources')) {
    scopes.add('resources');
    scopes.add('metrics');
    scopes.add('jobs');
  }
  if (permits(access, 'resources', 'operate')) scopes.add('logs');
  if (view('insights')) scopes.add('findings');
  if (view('incidents')) scopes.add('incidents');
  if (view('flows') || view('backups')) scopes.add('automation');
  if (view('delivery')) scopes.add('delivery');
  if (view('tests')) scopes.add('tests');
  if (view('costs')) scopes.add('costs');
  if (view('dashboards')) scopes.add('dashboards');
  return scopes;
}
