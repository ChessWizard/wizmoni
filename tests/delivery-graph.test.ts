import { describe, expect, it } from 'vitest';
import { layoutJobs, matchJobs, workflowJobs } from '@/core/delivery/graph';

const WORKFLOW = `name: Release
on: push
jobs:
  lint:
    runs-on: ubuntu-latest
  test:
    name: Unit tests
    strategy:
      matrix:
        node: [20, 22]
    needs: lint
  build:
    name: Build \${{ inputs.flavor }} image
    needs: [lint]
  deploy:
    needs: [test, build]
    uses: ./.github/workflows/deploy.yml
`;

describe('workflowJobs', () => {
  it('reads every job key, display name and needs', () => {
    expect(workflowJobs(WORKFLOW)).toEqual([
      { key: 'lint', name: null, needs: [] },
      { key: 'test', name: 'Unit tests', needs: ['lint'] },
      { key: 'build', name: 'Build ${{ inputs.flavor }} image', needs: ['lint'] },
      { key: 'deploy', name: null, needs: ['test', 'build'] },
    ]);
  });

  it('returns nothing for text that is not a workflow', () => {
    expect(workflowJobs('on: [push\n  : :')).toBeNull();
    expect(workflowJobs('name: no jobs')).toBeNull();
  });
});

describe('matchJobs', () => {
  it('maps the names GitHub reports to job keys, including matrix, expression and reusable-workflow names', () => {
    const specs = workflowJobs(WORKFLOW) ?? [];
    const names = ['lint', 'Unit tests (20)', 'Unit tests (22)', 'Build slim image', 'deploy / rollout', 'cleanup'];
    expect(Object.fromEntries(matchJobs(names, specs))).toEqual({
      lint: 'lint',
      'Unit tests (20)': 'test',
      'Unit tests (22)': 'test',
      'Build slim image': 'build',
      'deploy / rollout': 'deploy',
    });
  });
});

describe('layoutJobs', () => {
  const job = (id: string, key: string | null, needs: string[] = [], group: string | null = null, startedAt: number | null = null) => ({ id, key, needs, group, startedAt });

  it('puts each job one column after the jobs it waits for and draws an edge from each of them', () => {
    const layout = layoutJobs([job('1', 'lint'), job('2', 'test', ['lint'], null, 2), job('3', 'test', ['lint'], null, 1), job('4', 'build', ['lint']), job('5', 'deploy', ['test', 'build'])]);
    expect(layout.columns.map((column) => column.ids)).toEqual([['1'], ['3', '2', '4'], ['5']]);
    expect(layout.edges).toEqual(
      expect.arrayContaining([
        { from: '1', to: '2' },
        { from: '1', to: '3' },
        { from: '1', to: '4' },
        { from: '2', to: '5' },
        { from: '3', to: '5' },
        { from: '4', to: '5' },
      ]),
    );
    expect(layout.edges).toHaveLength(6);
  });

  it('uses stages as columns when there are no needs', () => {
    const layout = layoutJobs([job('a', 'compile', [], 'build'), job('b', 'unit', [], 'test'), job('c', 'lint', [], 'test'), job('d', 'ship', [], 'deploy')]);
    expect(layout.columns).toEqual([
      { label: 'build', ids: ['a'] },
      { label: 'test', ids: ['b', 'c'] },
      { label: 'deploy', ids: ['d'] },
    ]);
    expect(layout.edges).toHaveLength(4);
  });

  it('keeps parallel jobs in one column and survives a dependency cycle', () => {
    expect(layoutJobs([job('a', null), job('b', null)]).columns).toEqual([{ label: null, ids: ['a', 'b'] }]);
    const cyclic = layoutJobs([job('x', 'x', ['y']), job('y', 'y', ['x'])]);
    expect(cyclic.columns.flatMap((column) => column.ids).sort()).toEqual(['x', 'y']);
  });
});
