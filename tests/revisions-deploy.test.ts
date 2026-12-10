import { describe, expect, it } from 'vitest';
import type { DeployPlan, RunResourceState, RunTemplate } from '@/core/revisions/template';
import {
  CURRENT_TEMPLATE,
  RESTART_LABEL,
  buildTemplate,
  checkPlan,
  deleteRefusal,
  deployRequest,
  diffTemplates,
  keepTags,
  revisionConfig,
  splitWithTag,
  templateFromRevision,
} from '@/core/revisions/template';

const NOW = new Date('2026-12-10T09:30:00Z');
const LATEST = 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST';
const REVISION = 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION';

const template = (): RunTemplate => ({
  labels: { 'commit-sha': 'abc123', 'managed-by': 'github-actions' },
  serviceAccount: 'worker@example.iam.gserviceaccount.com',
  maxInstanceRequestConcurrency: 80,
  timeout: '300s',
  scaling: { minInstanceCount: 1, maxInstanceCount: 10 },
  containers: [
    {
      name: 'worker',
      image: 'europe-docker.pkg.dev/p/r/worker:1.0.0',
      env: [
        { name: 'APP_ENV', value: 'production' },
        { name: 'DB_PASSWORD', value: 'hunter2-secret' },
        { name: 'NATS_URL', valueSource: { secretKeyRef: { secret: 'projects/1/secrets/nats-url', version: '3' } } },
      ],
      resources: { limits: { cpu: '1', memory: '512Mi' } },
      ports: [{ containerPort: 8080 }],
    },
  ],
});

const service = (extra: Partial<RunResourceState> = {}): RunResourceState => ({
  template: template(),
  traffic: [{ type: LATEST, percent: 100 }],
  latestReadyRevision: 'projects/p/locations/r/services/worker/revisions/worker-00042-abc',
  latestCreatedRevision: 'projects/p/locations/r/services/worker/revisions/worker-00042-abc',
  etag: '"etag-1"',
  ...extra,
});

const plan = (extra: Partial<DeployPlan> = {}): DeployPlan => ({ source: CURRENT_TEMPLATE, traffic: 'none', ...extra });

describe('a new Cloud Run revision built from a plan', () => {
  it('changes only what the plan names and keeps every other variable', () => {
    const built = buildTemplate(
      { ...template(), revision: 'worker-old' },
      plan({ image: 'europe-docker.pkg.dev/p/r/worker:1.1.0', env: [{ name: 'APP_ENV', value: 'staging' }, { name: 'DB_PASSWORD', remove: true }, { name: 'NEW_FLAG', value: 'on' }], memory: '1Gi' }),
      'service',
      'worker',
      NOW,
    );
    expect(built.revision).toBeUndefined();
    expect(built.containers?.[0].image).toBe('europe-docker.pkg.dev/p/r/worker:1.1.0');
    expect(built.containers?.[0].env).toEqual([
      { name: 'APP_ENV', value: 'staging' },
      { name: 'NATS_URL', valueSource: { secretKeyRef: { secret: 'projects/1/secrets/nats-url', version: '3' } } },
      { name: 'NEW_FLAG', value: 'on' },
    ]);
    expect(built.containers?.[0].resources?.limits).toEqual({ cpu: '1', memory: '1Gi' });
    expect(built.serviceAccount).toBe('worker@example.iam.gserviceaccount.com');
    expect(built.scaling).toEqual({ minInstanceCount: 1, maxInstanceCount: 10 });
  });

  it('names the revision when asked and marks a restart with a label', () => {
    const built = buildTemplate(template(), plan({ revisionSuffix: 'v43', restart: true }), 'service', 'worker', NOW);
    expect(built.revision).toBe('worker-v43');
    expect(built.labels?.[RESTART_LABEL]).toBe('20261210t093000');
    expect(built.labels?.['commit-sha']).toBe('abc123');
  });

  it('leaves service-only settings out of a worker pool', () => {
    const built = buildTemplate(template(), plan({ concurrency: 10, timeoutSec: 60, minInstances: 3 }), 'workerPool', 'worker', NOW);
    expect(built.maxInstanceRequestConcurrency).toBe(80);
    expect(built.timeout).toBe('300s');
    expect(built.scaling).toEqual({ minInstanceCount: 1, maxInstanceCount: 10 });
  });

  it('copies only template fields from an earlier revision and drops system labels', () => {
    const revision = {
      name: 'projects/p/locations/r/services/worker/revisions/worker-00041-xyz',
      uid: 'u',
      createTime: '2026-12-01T00:00:00Z',
      conditions: [{ type: 'Ready' }],
      labels: { 'commit-sha': 'old', 'cloud.googleapis.com/location': 'europe-west4', 'serving.knative.dev/service': 'worker' },
      containers: template().containers,
      timeout: '120s',
    };
    expect(templateFromRevision(revision)).toEqual({ labels: { 'commit-sha': 'old' }, containers: template().containers, timeout: '120s' });
  });
});

describe('where the traffic goes after a deploy', () => {
  it('keeps the traffic on the running revision and tags the new one', () => {
    const request = deployRequest(service(), template(), plan({ image: 'img:2', revisionSuffix: 'canary-1', tag: 'canary' }), 'service', 'worker', NOW);
    expect(request.fields).toEqual(['template', 'traffic']);
    expect(request.split).toEqual([
      { type: REVISION, revision: 'worker-00042-abc', percent: 100 },
      { type: REVISION, revision: 'worker-canary-1', percent: 0, tag: 'canary' },
    ]);
    expect(request.body.etag).toBe('"etag-1"');
    expect(request.newRevision).toBe('worker-canary-1');
  });

  it('sends everything to the new revision and keeps the existing tags', () => {
    const current = service({ traffic: [{ type: LATEST, percent: 90 }, { type: REVISION, revision: 'worker-00040-old', percent: 10, tag: 'stable' }] });
    const request = deployRequest(current, template(), plan({ image: 'img:2', traffic: 'latest' }), 'service', 'worker', NOW);
    expect(request.split).toEqual([
      { type: LATEST, percent: 100 },
      { type: REVISION, revision: 'worker-00040-old', percent: 0, tag: 'stable' },
    ]);
  });

  it('pins a worker pool\'s instances the same way', () => {
    const pool: RunResourceState = { template: template(), instanceSplits: [{ type: 'INSTANCE_SPLIT_ALLOCATION_TYPE_LATEST', percent: 100 }], latestReadyRevision: 'x/revisions/pool-00007-q' };
    const request = deployRequest(pool, template(), plan({ image: 'img:2' }), 'workerPool', 'pool', NOW);
    expect(request.fields).toEqual(['template', 'instanceSplits']);
    expect(request.body.instanceSplits).toEqual([{ type: 'INSTANCE_SPLIT_ALLOCATION_TYPE_REVISION', revision: 'pool-00007-q', percent: 100 }]);
  });
});

describe('what a revision shows and what a comparison reveals', () => {
  it('shows variable names and secret references, never values', () => {
    const config = revisionConfig(template());
    expect(config.env).toEqual([
      { name: 'APP_ENV', source: 'literal' },
      { name: 'DB_PASSWORD', source: 'literal' },
      { name: 'NATS_URL', source: 'secret', secret: 'nats-url:3' },
    ]);
    expect(JSON.stringify(config)).not.toContain('hunter2');
  });

  it('reports a changed value without the value', () => {
    const after = buildTemplate(template(), plan({ env: [{ name: 'DB_PASSWORD', value: 'new-secret-value' }], image: 'img:2' }), 'service', 'worker', NOW);
    const changes = diffTemplates(template(), after);
    expect(changes).toContainEqual({ field: 'containers[0].image', before: 'europe-docker.pkg.dev/p/r/worker:1.0.0', after: 'img:2' });
    expect(changes).toContainEqual({ field: 'containers[0].env.DB_PASSWORD', before: 'value', after: 'value (changed)' });
    expect(JSON.stringify(changes)).not.toMatch(/hunter2|new-secret-value/);
  });
});

describe('the checks before anything reaches Cloud Run', () => {
  it('refuses plans that would fail or change nothing', () => {
    expect(checkPlan(plan(), 'service')).toBe('revisions.deploy.error.nothing');
    expect(checkPlan(plan({ restart: true }), 'service')).toBeNull();
    expect(checkPlan(plan({ source: 'worker-00041-xyz' }), 'service')).toBeNull();
    expect(checkPlan(plan({ memory: 'lots' }), 'service')).toBe('revisions.deploy.error.quantity');
    expect(checkPlan(plan({ minInstances: 5, maxInstances: 2 }), 'service')).toBe('revisions.deploy.error.instances');
    expect(checkPlan(plan({ tag: 'canary', image: 'img:2' }), 'service')).toBe('revisions.deploy.error.tagNeedsName');
    expect(checkPlan(plan({ tag: 'canary', revisionSuffix: 'c1' }), 'workerPool')).toBe('revisions.deploy.error.poolTag');
    expect(checkPlan(plan({ env: [{ name: 'BAD NAME', value: 'x' }] }), 'service')).toBe('revisions.deploy.error.env');
    expect(checkPlan(plan({ revisionSuffix: 'Has_Caps' }), 'service')).toBe('revisions.deploy.error.suffix');
  });

  it('never deletes the newest revision or one that serves traffic or a tag', () => {
    const current = service({ traffic: [{ type: LATEST, percent: 90 }, { type: REVISION, revision: 'worker-00040-old', percent: 10 }, { type: REVISION, revision: 'worker-00039-tag', percent: 0, tag: 'qa' }] });
    expect(deleteRefusal(current, 'service', 'worker-00042-abc')).toBe('revisions.delete.error.latest');
    expect(deleteRefusal(current, 'service', 'worker-00040-old')).toBe('revisions.delete.error.serving');
    expect(deleteRefusal(current, 'service', 'worker-00039-tag')).toBe('revisions.delete.error.serving');
    expect(deleteRefusal(current, 'service', 'worker-00030-gone')).toBeNull();
  });
});

describe('tags on the traffic split', () => {
  it('moves a tag to another revision and removes it again', () => {
    const current = [{ type: LATEST, percent: 100 }, { type: REVISION, revision: 'a', percent: 0, tag: 'qa' }];
    const moved = splitWithTag(current, 'b', 'qa');
    expect(moved).toEqual([{ type: LATEST, percent: 100 }, { type: REVISION, revision: 'b', percent: 0, tag: 'qa' }]);
    expect(splitWithTag(moved, 'b', null)).toEqual([{ type: LATEST, percent: 100 }]);
  });

  it('keeps existing tags when the split is changed', () => {
    const current = [{ type: REVISION, revision: 'a', percent: 100, tag: 'stable' }, { type: REVISION, revision: 'b', percent: 0, tag: 'qa' }];
    const next = keepTags([{ type: REVISION, revision: 'a', percent: 50 }, { type: REVISION, revision: 'c', percent: 50 }], current);
    expect(next).toEqual([
      { type: REVISION, revision: 'a', percent: 50, tag: 'stable' },
      { type: REVISION, revision: 'c', percent: 50 },
      { type: REVISION, revision: 'b', percent: 0, tag: 'qa' },
    ]);
  });
});
