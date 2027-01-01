import { describe, expect, it } from 'vitest';
import { claudePickSchema, projectClaudeSchema, resolveChoice } from '@/core/claude/processes';
import { assistantSettingsSchema } from '@/core/claude/scopes';
import { SUBJECT_CONTEXT_LIMIT, chatSubjectOf, fitSubjectContext, subjectBlock } from '@/core/claude/subject';
import type { ConflictSuggestion } from '@/core/delivery/conflicts';
import { conflictBlocks, conflictReport, mergeMessage, suggestionsOf } from '@/core/delivery/conflicts';
import type { RunDiagnosisResult } from '@/core/delivery/diagnosis';
import { EXCERPT_LIMIT, diagnosisOf, logsBlock } from '@/core/delivery/diagnosis';
import type { LogStep } from '@/core/delivery/logs';
import { failureExcerpt, parseJobLog, parseLine, stripAnsi, tailText } from '@/core/delivery/logs';
import type { MergeChunk } from '@/core/delivery/merge';
import { applyResolutions, conflictCount, diffLines, markerBlocks, markerLines, merge3, splitLines, unifiedRows, withEol, withMarkers } from '@/core/delivery/merge';
import { TEMPLATE_KEYS, WORKFLOW_PATH, blockingIssues, draftOf, lintWorkflow, proposalBranch, slugOf, templatesFor, workflowPathFor, workflowTemplate } from '@/core/delivery/workflows';
import type { HostTarget } from '@/core/hosts/target';

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

type Conflict = Extract<MergeChunk, { kind: 'conflict' }>;

describe('line diff and three-way merge', () => {
  it('rebuilds both sides from the diff on random inputs', () => {
    const next = random(7);
    for (let round = 0; round < 300; round += 1) {
      const a = Array.from({ length: Math.floor(next() * 30) }, () => `${Math.floor(next() * 5)}\n`);
      const b = Array.from({ length: Math.floor(next() * 30) }, () => `${Math.floor(next() * 5)}\n`);
      const ops = diffLines(a, b);
      const left: string[] = [];
      const right: string[] = [];
      let ia = 0;
      let ib = 0;
      for (const op of ops) {
        expect([op.a, op.b]).toEqual([ia, ib]);
        if (op.kind !== 'insert') {
          left.push(...op.lines);
          ia += op.lines.length;
        }
        if (op.kind !== 'delete') {
          right.push(...op.lines);
          ib += op.lines.length;
        }
      }
      expect(left).toEqual(a);
      expect(right).toEqual(b);
    }
  });

  it('merges edits to different lines and stops on edits to the same lines', () => {
    const base = splitLines('a\nb\nc\nd\ne\n');
    const clean = merge3(base, splitLines('a\nB\nc\nd\ne\n'), splitLines('a\nb\nc\nD\ne\n'));
    expect(conflictCount(clean)).toBe(0);
    expect(applyResolutions(clean, []).text).toBe('a\nB\nc\nD\ne\n');
    const same = merge3(base, splitLines('a\nZ\nc\nd\ne\n'), splitLines('a\nZ\nc\nd\ne\n'));
    expect(applyResolutions(same, []).text).toBe('a\nZ\nc\nd\ne\n');
    const conflict = merge3(base, splitLines('a\nX\nc\nd\ne\n'), splitLines('a\nY\nc\nd\ne\n'));
    expect(conflictCount(conflict)).toBe(1);
    expect(applyResolutions(conflict, [])).toEqual({ text: 'a\nc\nd\ne\n', unresolved: 1 });
    expect(applyResolutions(conflict, [{ choice: 'ours' }]).text).toBe('a\nX\nc\nd\ne\n');
    expect(applyResolutions(conflict, [{ choice: 'theirs' }]).text).toBe('a\nY\nc\nd\ne\n');
    expect(applyResolutions(conflict, [{ choice: 'oursThenTheirs' }]).text).toBe('a\nX\nY\nc\nd\ne\n');
    expect(applyResolutions(conflict, [{ choice: 'theirsThenOurs' }]).text).toBe('a\nY\nX\nc\nd\ne\n');
    expect(applyResolutions(conflict, [{ choice: 'base' }]).text).toBe('a\nb\nc\nd\ne\n');
    expect(applyResolutions(conflict, [{ choice: 'custom', text: 'Z' }]).text).toBe('a\nZ\nc\nd\ne\n');
    expect(applyResolutions(conflict, [{ choice: 'custom', text: '' }]).text).toBe('a\nc\nd\ne\n');
  });

  it('keeps one-sided edits in random three-way merges', () => {
    const next = random(11);
    for (let round = 0; round < 200; round += 1) {
      const base = Array.from({ length: 20 }, (_, index) => `line${index}\n`);
      const ours = [...base];
      const theirs = [...base];
      const i = Math.floor(next() * 10);
      const j = 10 + Math.floor(next() * 10);
      ours[i] = `ours${i}\n`;
      theirs[j] = `theirs${j}\n`;
      if (next() > 0.5) ours.splice(i + 1, 0, 'extra\n');
      const merged = applyResolutions(merge3(base, ours, theirs), []);
      if (j > i + 1) {
        expect(merged.unresolved).toBe(0);
        expect(merged.text).toContain(`ours${i}\n`);
        expect(merged.text).toContain(`theirs${j}\n`);
      }
    }
  });

  it('writes git conflict markers, keeps resolved conflicts and finds what is left', () => {
    const base = splitLines('a\nb\nc\nd\ne\n');
    const chunks = merge3(base, splitLines('a\nX\nc\nd\nP\n'), splitLines('a\nY\nc\nd\nQ\n'));
    expect(conflictCount(chunks)).toBe(2);
    const marked = withMarkers(chunks, { ours: 'feature', theirs: 'main' });
    expect(marked).toBe('a\n<<<<<<< feature\nX\n=======\nY\n>>>>>>> main\nc\nd\n<<<<<<< feature\nP\n=======\nQ\n>>>>>>> main\n');
    expect(markerLines(marked)).toEqual([2, 4, 6, 9, 11, 13]);
    expect(markerBlocks(marked)).toBe(2);
    const partly = withMarkers(chunks, { ours: 'feature', theirs: 'main' }, [{ choice: 'theirs' }]);
    expect(partly).toBe('a\nY\nc\nd\n<<<<<<< feature\nP\n=======\nQ\n>>>>>>> main\n');
    expect(markerBlocks(partly)).toBe(1);
  });

  it('does not take Markdown underlines for conflict markers', () => {
    expect(markerLines('License\n=======\n\nMIT\n')).toEqual([]);
    expect(markerLines('a\n=======\n>>>>>>> main\n')).toEqual([3]);
    expect(markerLines('<<<<<<< ours\nx\n||||||| base\ny\n=======\nz\n>>>>>>> theirs\n')).toEqual([1, 3, 5, 7]);
  });

  it('handles a conflict on a last line without a newline', () => {
    const chunks = merge3(splitLines('a\nb'), splitLines('a\nX'), splitLines('a\nY'));
    expect(withMarkers(chunks, { ours: 'o', theirs: 't' })).toBe('a\n<<<<<<< o\nX\n=======\nY\n>>>>>>> t\n');
    expect(applyResolutions(chunks, [{ choice: 'ours' }]).text).toBe('a\nX');
    expect(applyResolutions(chunks, [{ choice: 'oursThenTheirs' }]).text).toBe('a\nX\nY');
    const conflict = chunks.find((chunk): chunk is Conflict => chunk.kind === 'conflict') as Conflict;
    expect(withEol('Z', conflict)).toBe('Z');
    const middle = merge3(splitLines('a\nb\nc\n'), splitLines('a\nX\nc\n'), splitLines('a\nY\nc\n')).find((chunk): chunk is Conflict => chunk.kind === 'conflict') as Conflict;
    expect(withEol('Z', middle)).toBe('Z\n');
    expect(withEol('', middle)).toBe('');
  });

  it('lays out a unified diff with folded context', () => {
    const rows = unifiedRows('a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n', 'a\nb\nc\nd\ne\nF\ng\nh\ni\nj\n', 1);
    expect(rows.filter((row) => row.kind === 'delete').map((row) => [row.oldNo, row.newNo])).toEqual([[6, null]]);
    expect(rows.filter((row) => row.kind === 'insert').map((row) => [row.oldNo, row.newNo])).toEqual([[null, 6]]);
    expect(rows.filter((row) => row.kind === 'equal').map((row) => row.oldNo)).toEqual([5, 7]);
    expect(rows.some((row) => row.kind === 'skip')).toBe(true);
  });
});

describe('job logs', () => {
  const at = (time: string) => Date.parse(`2026-12-14T10:00:${time}Z`);
  const steps: LogStep[] = [
    { number: 1, name: 'Set up job', state: 'success', startedAt: at('00'), finishedAt: at('02') },
    { number: 2, name: 'Build', state: 'failure', startedAt: at('03.400'), finishedAt: at('04') },
  ];
  const text = [
    'no timestamp yet',
    '2026-12-14T10:00:00.100Z Current runner version',
    '2026-12-14T10:00:01.000Z ##[group]Operating System',
    '2026-12-14T10:00:01.100Z ##[endgroup]',
    '2026-12-14T10:00:03.200Z > npm run build',
    '2026-12-14T10:00:03.300Z npm ERR! missing script: build',
    '2026-12-14T10:00:03.400Z ##[warning]Node 16 is deprecated',
    '2026-12-14T10:00:03.500Z \u001b[31m##[error]Process completed with exit code 1.\u001b[0m',
    '',
  ].join('\n');

  it('reads timestamps, workflow commands and error lines', () => {
    expect(stripAnsi('\u001b[31mred\u001b[0m plain')).toBe('red plain');
    expect(parseLine('2026-12-14T10:00:01.000Z ##[error]boom', 4, null)).toEqual({ n: 4, at: at('01'), text: 'boom', kind: 'error' });
    expect(parseLine('2026-12-14T10:00:01.000Z ##[endgroup]', 5, null)).toBeNull();
    expect(parseLine('npm ERR! code ELIFECYCLE', 6, 99)).toEqual({ n: 6, at: 99, text: 'npm ERR! code ELIFECYCLE', kind: 'error' });
    expect(parseLine('[command]/usr/bin/git fetch', 7, null)).toMatchObject({ kind: 'command', text: '/usr/bin/git fetch' });
    expect(parseLine('Errors: 0 found', 8, null)).toMatchObject({ kind: 'plain' });
  });

  it('splits a job log into its steps by start time', () => {
    const parsed = parseJobLog(text, steps);
    expect(parsed.sections.map((section) => [section.step, section.lines.length, section.errors, section.warnings])).toEqual([
      [null, 1, 0, 0],
      [1, 2, 0, 0],
      [2, 4, 2, 1],
    ]);
    expect([parsed.lines, parsed.errors, parsed.warnings]).toEqual([7, 2, 1]);
    expect(parsed.sections[2].lines.map((line) => line.kind)).toEqual(['plain', 'error', 'warning', 'error']);
  });

  it('keeps the head, the tail and the errors of a long step', () => {
    const lines = Array.from({ length: 20 }, (_, index) => (index === 5 ? 'Error: disk full' : `line ${index}`));
    const [section] = parseJobLog(lines.join('\n'), [], 8).sections;
    expect(section.lines.map((line) => line.n)).toEqual([1, 2, 6, 15, 16, 17, 18, 19, 20]);
    expect(section.hidden).toBe(11);
  });

  it('quotes the failing step for Claude and keeps only the tail of huge logs', () => {
    const excerpt = failureExcerpt(parseJobLog(text, steps));
    expect(excerpt.split('\n')[0]).toBe('--- step 2: Build (failure) ---');
    expect(excerpt).toContain('5: ERROR npm ERR! missing script: build');
    expect(excerpt).toContain('6: WARN Node 16 is deprecated');
    expect(excerpt).toContain('7: ERROR Process completed with exit code 1.');
    expect(excerpt).not.toContain('Current runner version');
    expect(tailText('a\nb\nc\nd', 4)).toEqual({ text: 'c\nd', truncated: true });
    expect(tailText('short', 10)).toEqual({ text: 'short', truncated: false });
  });
});

describe('workflow authoring', () => {
  const AZURE_ID = '33333333-3333-4333-8333-333333333333';
  const hosts: HostTarget[] = [
    { type: 'cloud_run_service', project: 'acme-prod', region: 'europe-west1', name: 'api' },
    { type: 'cloud_run_worker_pool', project: 'acme-prod', region: 'europe-west1', name: 'worker' },
    { type: 'cloud_run_job', project: 'acme-prod', region: 'europe-west1', name: 'nightly' },
    { type: 'kubernetes', namespace: 'prod', workload: 'deployment', name: 'api', container: 'api' },
    { type: 'docker', container: 'shop-api-1', composeProject: 'shop', composeService: 'api' },
    { type: 'gce', project: 'acme-prod', zone: 'europe-west1-b', instance: 'vm-1', disks: [] },
    { type: 'aws_ecs', region: 'eu-central-1', cluster: 'shop', name: 'api' },
    { type: 'aws_ecs_task', region: 'eu-central-1', cluster: 'shop', name: 'report' },
    { type: 'aws_lambda', region: 'eu-central-1', cluster: '', name: 'mailer:live' },
    { type: 'aws_ec2', region: 'eu-central-1', cluster: '', name: 'i-0abc12345678' },
    { type: 'azure_container_app', subscription: AZURE_ID, group: 'shop-rg', name: 'api' },
    { type: 'azure_container_job', subscription: AZURE_ID, group: 'shop-rg', name: 'nightly' },
    { type: 'azure_app_service', subscription: AZURE_ID, group: 'shop-rg', name: 'site' },
    { type: 'azure_vm', subscription: AZURE_ID, group: 'shop-rg', name: 'vm-1' },
    { type: 'none' },
  ];

  it('offers every template somewhere and each one passes the lint with a manual trigger', () => {
    expect(new Set(hosts.flatMap(templatesFor))).toEqual(new Set(TEMPLATE_KEYS));
    for (const host of hosts) {
      for (const key of templatesFor(host)) {
        const template = workflowTemplate(key, { name: 'Deploy API', branch: 'release/1.x', host });
        expect(template.path).toBe('.github/workflows/deploy-api.yml');
        expect(blockingIssues(lintWorkflow(template.content))).toEqual([]);
        expect(lintWorkflow(template.content).map((issue) => issue.code)).not.toContain('noDispatch');
        expect(template.content).toContain('workflow_dispatch');
        expect(template.content).not.toMatch(/\t/);
        for (const need of template.needs) expect(template.content).toContain(need.name);
      }
    }
  });

  it('flags broken workflows', () => {
    const codes = (text: string) => lintWorkflow(text).map((issue) => `${issue.level}:${issue.code}`);
    expect(codes('  \n')).toEqual(['error:empty']);
    expect(codes('name: x\non: push\njobs:\n\tbuild:\n    runs-on: ubuntu-latest\n')).toContain('error:tab');
    expect(codes('jobs:\n  a:\n    runs-on: ubuntu-latest\n')).toEqual(expect.arrayContaining(['info:noName', 'error:noTrigger']));
    expect(codes('name: x\non: push\n')).toEqual(expect.arrayContaining(['error:noJobs', 'warning:noRunsOn', 'warning:noDispatch']));
    expect(codes('name: x\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@main\n      - uses: ./local\n      - run: echo ${{ secrets.TOKEN }}\n')).toEqual(expect.arrayContaining(['warning:unpinned', 'warning:secretEcho']));
    expect(codes('name: x\non: push\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: google-github-actions/auth@v2\n        with:\n          workload_identity_provider: p\n')).toContain('error:idToken');
    const signIn = (uses: string, input: string, top = '') => codes(`name: x\non: push\n${top}jobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: ${uses}\n        with:\n${input}`);
    expect(signIn('aws-actions/configure-aws-credentials@v6', '          role-to-assume: r\n')).toContain('error:idToken');
    expect(signIn('aws-actions/configure-aws-credentials@v6', '          role-to-assume: r\n          aws-access-key-id: k\n')).not.toContain('error:idToken');
    expect(signIn('azure/login@v3', '          client-id: c\n')).toContain('error:idToken');
    expect(signIn('azure/login@v3', '          creds: c\n')).not.toContain('error:idToken');
    expect(signIn('azure/login@v3', '          client-id: c\n', 'permissions:\n  id-token: write\n')).not.toContain('error:idToken');
    expect(signIn('azure/login@v3', '          client-id: c\n', 'permissions: write-all\n')).not.toContain('error:idToken');
    expect(codes('name: x\n<<<<<<< ours\non: push\n=======\non: pull_request\n>>>>>>> theirs\n')).toContain('error:markers');
  });

  it('names files and proposal branches safely and cleans Claude drafts', () => {
    expect(slugOf('Deploy İstanbul API!')).toBe('deploy-istanbul-api');
    expect(slugOf('***')).toBe('deploy');
    expect(workflowPathFor('Nightly Job')).toBe('.github/workflows/nightly-job.yml');
    expect(WORKFLOW_PATH.test('.github/workflows/../secrets.yml')).toBe(false);
    expect(proposalBranch('.github/workflows/deploy-api.yml', 36 ** 3)).toBe('wizmoni/deploy-api-1000');
    const draft = draftOf(
      {
        path: '../escape.yml',
        content: 'name: x',
        summary: 's',
        needs: [
          { name: 'GCP_SERVICE_ACCOUNT', kind: 'variable', purpose: 'p' },
          { name: 'GITHUB_TOKEN', kind: 'secret', purpose: 'p' },
          { name: 'bad name', kind: 'secret', purpose: 'p' },
        ],
        setup: [],
        warnings: [],
      },
      '.github/workflows/deploy.yml',
    );
    expect(draft.path).toBe('.github/workflows/deploy.yml');
    expect(draft.needs.map((need) => need.name)).toEqual(['GCP_SERVICE_ACCOUNT']);
  });
});

describe('Claude on failed runs, chats and conflicts', () => {
  const diagnosis: RunDiagnosisResult = {
    summary: 'The build script is missing.',
    category: 'build',
    confidence: 'high',
    cause: 'package.json has no build script.',
    failedStep: { job: 'build', step: 'Build' },
    evidence: [{ job: 'build', line: 5, text: 'npm ERR! missing script: build', why: 'npm says so' }],
    fixes: [{ title: 'Add the script', detail: 'Add "build" to package.json.', kind: 'code', files: ['package.json'] }],
    rerunLikelyHelps: false,
    workflowPatch: { path: './.github/workflows/deploy.yml', content: 'name: Deploy\n', explanation: 'Runs the right script.' },
    questions: [],
  };

  it('keeps a workflow patch only for the workflow that ran', () => {
    expect(diagnosisOf(diagnosis, '.github/workflows/deploy.yml').workflowPatch).toEqual({ path: '.github/workflows/deploy.yml', content: 'name: Deploy\n', explanation: 'Runs the right script.' });
    expect(diagnosisOf(diagnosis, '.github/workflows/other.yml').workflowPatch).toBeNull();
    expect(diagnosisOf(diagnosis, null).workflowPatch).toBeNull();
  });

  it('keeps the log excerpts Claude sees within budget, the newest lines first', () => {
    const block = logsBlock(
      [
        { name: 'build', state: 'failure', excerpt: `${'x'.repeat(EXCERPT_LIMIT)}END` },
        { name: 'test "unit"', state: 'failure', excerpt: 'never fits' },
      ],
      ['deploy'],
    );
    expect(block).toContain('END');
    expect(block).not.toContain('never fits');
    expect(block).toContain(`<job name="test 'unit'" state="failure">`);
    expect(block).toContain('Logs not available for: deploy');
  });

  it('accepts only well-formed chat subjects and caps their material', () => {
    const subject = chatSubjectOf({ kind: 'run', ref: 'run-1', label: 'Deploy "api" #4', href: '/p/shop/delivery?run=run-1', context: 'facts' });
    expect(subject).toEqual({ kind: 'run', ref: 'run-1', label: 'Deploy "api" #4', href: '/p/shop/delivery?run=run-1', context: 'facts' });
    expect(chatSubjectOf({ kind: 'deploy', ref: 'x', label: '', context: '' })).toBeNull();
    expect(chatSubjectOf(null)).toBeNull();
    expect(subjectBlock(subject as NonNullable<typeof subject>).split('\n')[0]).toBe(`<conversation_subject kind="run" label="Deploy 'api' #4">`);
    const long = fitSubjectContext('y'.repeat(SUBJECT_CONTEXT_LIMIT + 5));
    expect(long.length).toBeLessThanOrEqual(SUBJECT_CONTEXT_LIMIT);
    expect(long.endsWith('[material truncated]')).toBe(true);
  });

  it('shows Claude each conflict with its ancestor and context, and keeps only valid answers', () => {
    const chunks = merge3(splitLines('a\nb\nc\nd\ne\nf\n'), splitLines('a\nb\nX\nd\ne\nf\n'), splitLines('a\nb\nY\nd\ne\nf\n'));
    const block = conflictBlocks('src/app.ts', chunks, 2);
    expect(block.startsWith('<file path="src/app.ts">\n<conflict index="0">')).toBe(true);
    expect(block).toContain('<context_before>\na\nb\n</context_before>\n<base>\nc\n</base>\n<ours>\nX\n</ours>\n<theirs>\nY\n</theirs>\n<context_after>\nd\ne\n</context_after>');
    const suggestion: ConflictSuggestion = {
      summary: 'Both sides renamed the call.',
      files: [
        {
          path: 'src/app.ts',
          conflicts: [
            { index: 0, choice: 'theirs', text: 'ignored', explanation: 'Main renamed it.', confidence: 'high' },
            { index: 3, choice: 'ours', text: '', explanation: 'No such conflict.', confidence: 'low' },
          ],
        },
        { path: 'src/unknown.ts', conflicts: [{ index: 0, choice: 'ours', text: '', explanation: 'Not asked.', confidence: 'low' }] },
      ],
    };
    expect(suggestionsOf(suggestion, new Map([['src/app.ts', 1]])).files).toEqual([{ path: 'src/app.ts', conflicts: [{ index: 0, choice: 'theirs', text: '', explanation: 'Main renamed it.', confidence: 'high' }] }]);
    const report = conflictReport({ summary: 'Merged the docs.', files: [{ path: 'README.md', conflicts: [{ index: 0, choice: 'custom', text: 'Run ```npm test```\n', explanation: 'Kept both commands.', confidence: 'medium' }] }] });
    expect(report).toBe('Merged the docs.\n\n### README.md\n\n- #1 · custom · medium: Kept both commands.\n\n````\nRun ```npm test```\n````');
    expect(mergeMessage('main', 'feature/login')).toBe("Merge branch 'main' into feature/login");
  });

  it('resolves model and effort per call, then per project process, then globally', () => {
    const settings = assistantSettingsSchema.parse({});
    const project = projectClaudeSchema.parse({ processes: { conflicts: { model: 'claude-sonnet-5-5', effort: 'low' }, nonsense: { model: 'x' } } });
    expect(Object.keys(project.processes)).toEqual(['conflicts']);
    expect(resolveChoice(settings, project, 'conflicts')).toEqual({ model: 'claude-sonnet-5-5', effort: 'low', modelFrom: 'project', effortFrom: 'project' });
    expect(resolveChoice(settings, project, 'conflicts', { model: 'claude-opus-5-5', effort: 'max' })).toEqual({ model: 'claude-opus-5-5', effort: 'max', modelFrom: 'call', effortFrom: 'call' });
    expect(resolveChoice(settings, project, 'conflicts', { model: 'not a model!', effort: 'turbo' })).toMatchObject({ modelFrom: 'project', effortFrom: 'project' });
    expect(resolveChoice(settings, project, 'workflows')).toEqual({ model: settings.analysis.model, effort: settings.analysis.effort, modelFrom: 'global', effortFrom: 'global' });
    expect(resolveChoice(settings, null, 'chat')).toMatchObject({ model: settings.chat.model, effort: settings.chat.effort });
    expect(claudePickSchema.parse({ model: 'not a model!', effort: 'turbo', language: 'de' })).toEqual({ model: null, effort: null, language: null });
    expect(claudePickSchema.parse({ model: 'claude-opus-5-5', effort: 'high', language: 'tr' })).toEqual({ model: 'claude-opus-5-5', effort: 'high', language: 'tr' });
  });
});
