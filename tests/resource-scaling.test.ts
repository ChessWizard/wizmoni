import { describe, expect, it } from 'vitest';
import { API_PLATFORMS, WORKER_PLATFORMS, canResize, canScale } from '@/core/resources/kinds';

describe('setting the number of instances', () => {
  it('is offered where a platform keeps instances running, and nowhere else', () => {
    const all = [...new Set<string>([...WORKER_PLATFORMS, ...API_PLATFORMS])];
    expect(all.filter((platform) => !canScale(platform)).sort()).toEqual(['aws_ecs_task', 'aws_lambda', 'azure_container_job', 'cloud_run_job', 'none']);
    expect(['', null, undefined].filter((platform) => canScale(platform))).toEqual([]);
  });

  it('changes the size of a function, but not of a job or a compose service', () => {
    const all = [...new Set<string>([...WORKER_PLATFORMS, ...API_PLATFORMS])];
    expect(all.filter((platform) => !canResize(platform)).sort()).toEqual(['aws_ecs_task', 'azure_container_job', 'cloud_run_job', 'docker', 'none']);
  });
});
