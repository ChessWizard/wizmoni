import { z } from 'zod';
import type { OutputLanguage } from '@/core/claude/prompts';
import type { HostTarget } from '@/core/hosts/target';
import { CLOUD_TEMPLATE_KEYS, cloudSummary, cloudTemplate, cloudTemplatesFor } from './cloud-templates';
import type { TemplateInput, TemplateNeed } from './template-parts';
import { header, quote, slugOf } from './template-parts';

export const WORKFLOW_DIR = '.github/workflows';
export const WORKFLOW_PATH = /^\.github\/workflows\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/;
export const WORKFLOW_MAX_BYTES = 200_000;

export const TEMPLATE_KEYS = ['cloudRunService', 'cloudRunWorkerPool', 'cloudRunJob', 'gke', ...CLOUD_TEMPLATE_KEYS, 'kubernetes', 'compose', 'ssh', 'image', 'blank'] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export interface WorkflowTemplate {
  key: TemplateKey;
  path: string;
  content: string;
  needs: TemplateNeed[];
}

export type { TemplateInput, TemplateNeed };
export { slugOf };

export function workflowPathFor(name: string): string {
  return `${WORKFLOW_DIR}/${slugOf(name)}.yml`;
}

export function templatesFor(host: HostTarget): TemplateKey[] {
  switch (host.type) {
    case 'cloud_run_service':
      return ['cloudRunService', 'image', 'blank'];
    case 'cloud_run_worker_pool':
      return ['cloudRunWorkerPool', 'image', 'blank'];
    case 'cloud_run_job':
      return ['cloudRunJob', 'image', 'blank'];
    case 'kubernetes':
      return ['gke', 'eks', 'aks', 'kubernetes', 'image', 'blank'];
    case 'docker':
      return ['compose', 'image', 'blank'];
    case 'gce':
    case 'aws_ec2':
    case 'azure_vm':
      return ['ssh', 'image', 'blank'];
    default: {
      const own = cloudTemplatesFor(host);
      return own.length ? [...own, 'image', 'blank'] : ['image', 'ssh', 'blank'];
    }
  }
}

const GCP_AUTH = [
  '      - id: auth',
  '        uses: google-github-actions/auth@v2',
  '        with:',
  '          workload_identity_provider: ${{ secrets.GCP_WORKLOAD_IDENTITY_PROVIDER }}',
  '          service_account: ${{ secrets.GCP_SERVICE_ACCOUNT }}',
  '',
  '      - uses: google-github-actions/setup-gcloud@v2',
  '',
];

const GCP_NEEDS: TemplateNeed[] = [
  { name: 'GCP_WORKLOAD_IDENTITY_PROVIDER', kind: 'secret' },
  { name: 'GCP_SERVICE_ACCOUNT', kind: 'secret' },
  { name: 'ARTIFACT_REPOSITORY_URL', kind: 'variable' },
];

function artifactBuild(): string[] {
  return [
    '      - name: Build and push the image',
    '        run: |',
    '          gcloud auth configure-docker "${IMAGE%%/*}" --quiet',
    '          docker build -t "${IMAGE}:${GITHUB_SHA}" .',
    '          docker push "${IMAGE}:${GITHUB_SHA}"',
    '',
  ];
}

function cloudRun(input: TemplateInput, host: { project: string; region: string; name: string }, deploy: string[]): string {
  return [
    ...header(input.name, input.branch, ['  id-token: write']),
    'env:',
    `  PROJECT_ID: ${quote(host.project || 'my-project')}`,
    `  REGION: ${quote(host.region || 'europe-west1')}`,
    `  TARGET: ${quote(host.name || 'my-service')}`,
    '  IMAGE: ${{ vars.ARTIFACT_REPOSITORY_URL }}',
    '',
    'jobs:',
    '  deploy:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '',
    ...GCP_AUTH,
    ...artifactBuild(),
    ...deploy,
  ].join('\n');
}

function ghcrBuild(): string[] {
  return [
    '      - name: Log in to GitHub Container Registry',
    '        uses: docker/login-action@v3',
    '        with:',
    '          registry: ghcr.io',
    '          username: ${{ github.actor }}',
    '          password: ${{ secrets.GITHUB_TOKEN }}',
    '',
    '      - name: Build and push the image',
    '        id: image',
    '        run: |',
    '          IMAGE="ghcr.io/${GITHUB_REPOSITORY,,}"',
    '          docker build -t "${IMAGE}:${GITHUB_SHA}" .',
    '          docker push "${IMAGE}:${GITHUB_SHA}"',
    '          echo "ref=${IMAGE}:${GITHUB_SHA}" >> "$GITHUB_OUTPUT"',
    '',
  ];
}

function sshSetup(): string[] {
  return [
    '      - name: Prepare SSH',
    '        env:',
    '          SSH_KEY: ${{ secrets.DEPLOY_SSH_KEY }}',
    '          KNOWN_HOSTS: ${{ secrets.DEPLOY_KNOWN_HOSTS }}',
    '        run: |',
    '          mkdir -p ~/.ssh',
    '          install -m 600 /dev/null ~/.ssh/deploy_key',
    '          printf \'%s\\n\' "$SSH_KEY" > ~/.ssh/deploy_key',
    '          printf \'%s\\n\' "$KNOWN_HOSTS" >> ~/.ssh/known_hosts',
    '',
  ];
}

const SSH_NEEDS: TemplateNeed[] = [
  { name: 'DEPLOY_SSH_KEY', kind: 'secret' },
  { name: 'DEPLOY_KNOWN_HOSTS', kind: 'secret' },
  { name: 'DEPLOY_HOST', kind: 'variable' },
  { name: 'DEPLOY_USER', kind: 'variable' },
];

export function workflowTemplate(key: TemplateKey, input: TemplateInput): WorkflowTemplate {
  const host = input.host;
  const path = workflowPathFor(input.name);
  switch (key) {
    case 'cloudRunService': {
      const target = host.type === 'cloud_run_service' ? host : { project: '', region: '', name: '' };
      return {
        key,
        path,
        content: cloudRun(input, target, ['      - name: Deploy to Cloud Run', '        run: |', '          gcloud run deploy "${TARGET}" --image "${IMAGE}:${GITHUB_SHA}" --region "${REGION}" --project "${PROJECT_ID}" --quiet', '']),
        needs: GCP_NEEDS,
      };
    }
    case 'cloudRunWorkerPool': {
      const target = host.type === 'cloud_run_worker_pool' ? host : { project: '', region: '', name: '' };
      return {
        key,
        path,
        content: cloudRun(input, target, ['      - name: Deploy the worker pool', '        run: |', '          gcloud beta run worker-pools deploy "${TARGET}" --image "${IMAGE}:${GITHUB_SHA}" --region "${REGION}" --project "${PROJECT_ID}" --quiet', '']),
        needs: GCP_NEEDS,
      };
    }
    case 'cloudRunJob': {
      const target = host.type === 'cloud_run_job' ? host : { project: '', region: '', name: '' };
      return {
        key,
        path,
        content: cloudRun(input, target, ['      - name: Update the Cloud Run job', '        run: |', '          gcloud run jobs deploy "${TARGET}" --image "${IMAGE}:${GITHUB_SHA}" --region "${REGION}" --project "${PROJECT_ID}" --quiet', '']),
        needs: GCP_NEEDS,
      };
    }
    case 'gke': {
      const target = host.type === 'kubernetes' ? host : { namespace: 'default', workload: 'deployment' as const, name: 'my-app', container: 'app' };
      return {
        key,
        path,
        content: [
          ...header(input.name, input.branch, ['  id-token: write']),
          'env:',
          '  IMAGE: ${{ vars.ARTIFACT_REPOSITORY_URL }}',
          `  NAMESPACE: ${quote(target.namespace)}`,
          `  WORKLOAD: ${quote(`${target.workload}/${target.name}`)}`,
          `  CONTAINER: ${quote(target.container || target.name)}`,
          '',
          'jobs:',
          '  deploy:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '',
          ...GCP_AUTH,
          '      - name: Build and push the image',
          '        run: |',
          '          gcloud auth configure-docker "${IMAGE%%/*}" --quiet',
          '          docker build -t "${IMAGE}:${GITHUB_SHA}" .',
          '          docker push "${IMAGE}:${GITHUB_SHA}"',
          '',
          '      - uses: google-github-actions/get-gke-credentials@v2',
          '        with:',
          '          cluster_name: ${{ vars.GKE_CLUSTER }}',
          '          location: ${{ vars.GKE_LOCATION }}',
          '',
          '      - name: Roll out',
          '        run: |',
          '          kubectl -n "${NAMESPACE}" set image "${WORKLOAD}" "${CONTAINER}=${IMAGE}:${GITHUB_SHA}"',
          '          kubectl -n "${NAMESPACE}" rollout status "${WORKLOAD}" --timeout=10m',
          '',
        ].join('\n'),
        needs: [...GCP_NEEDS, { name: 'GKE_CLUSTER', kind: 'variable' }, { name: 'GKE_LOCATION', kind: 'variable' }],
      };
    }
    case 'kubernetes': {
      const target = host.type === 'kubernetes' ? host : { namespace: 'default', workload: 'deployment' as const, name: 'my-app', container: 'app' };
      return {
        key,
        path,
        content: [
          ...header(input.name, input.branch, ['  packages: write']),
          'env:',
          `  NAMESPACE: ${quote(target.namespace)}`,
          `  WORKLOAD: ${quote(`${target.workload}/${target.name}`)}`,
          `  CONTAINER: ${quote(target.container || target.name)}`,
          '',
          'jobs:',
          '  deploy:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '',
          ...ghcrBuild(),
          '      - name: Roll out',
          '        env:',
          '          KUBECONFIG_DATA: ${{ secrets.KUBECONFIG }}',
          '          IMAGE_REF: ${{ steps.image.outputs.ref }}',
          '        run: |',
          '          install -m 600 /dev/null "$RUNNER_TEMP/kubeconfig"',
          '          printf \'%s\' "$KUBECONFIG_DATA" > "$RUNNER_TEMP/kubeconfig"',
          '          export KUBECONFIG="$RUNNER_TEMP/kubeconfig"',
          '          kubectl -n "${NAMESPACE}" set image "${WORKLOAD}" "${CONTAINER}=${IMAGE_REF}"',
          '          kubectl -n "${NAMESPACE}" rollout status "${WORKLOAD}" --timeout=10m',
          '',
        ].join('\n'),
        needs: [{ name: 'KUBECONFIG', kind: 'secret' }],
      };
    }
    case 'compose': {
      const target = host.type === 'docker' ? host : { container: 'app', composeProject: '', composeService: 'app' };
      const service = target.composeService || target.container || 'app';
      const project = target.composeProject ? ` -p ${target.composeProject}` : '';
      return {
        key,
        path,
        content: [
          ...header(input.name, input.branch, ['  packages: write']),
          'jobs:',
          '  deploy:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '',
          ...ghcrBuild(),
          ...sshSetup(),
          '      - name: Pull and restart the service',
          '        env:',
          '          DEPLOY_HOST: ${{ vars.DEPLOY_HOST }}',
          '          DEPLOY_USER: ${{ vars.DEPLOY_USER }}',
          '          COMPOSE_DIR: ${{ vars.COMPOSE_DIR }}',
          '          IMAGE_REF: ${{ steps.image.outputs.ref }}',
          '        run: |',
          `          ssh -i ~/.ssh/deploy_key "$DEPLOY_USER@$DEPLOY_HOST" "cd '$COMPOSE_DIR' && IMAGE_REF='$IMAGE_REF' docker compose${project} pull ${service} && IMAGE_REF='$IMAGE_REF' docker compose${project} up -d ${service}"`,
          '',
        ].join('\n'),
        needs: [...SSH_NEEDS, { name: 'COMPOSE_DIR', kind: 'variable' }],
      };
    }
    case 'ssh':
      return {
        key,
        path,
        content: [
          ...header(input.name, input.branch),
          'jobs:',
          '  deploy:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '',
          ...sshSetup(),
          '      - name: Run the deploy command on the server',
          '        env:',
          '          DEPLOY_HOST: ${{ vars.DEPLOY_HOST }}',
          '          DEPLOY_USER: ${{ vars.DEPLOY_USER }}',
          '          DEPLOY_COMMAND: ${{ vars.DEPLOY_COMMAND }}',
          '        run: |',
          '          ssh -i ~/.ssh/deploy_key "$DEPLOY_USER@$DEPLOY_HOST" "$DEPLOY_COMMAND"',
          '',
        ].join('\n'),
        needs: [...SSH_NEEDS, { name: 'DEPLOY_COMMAND', kind: 'variable' }],
      };
    case 'image':
      return {
        key,
        path,
        content: [...header(input.name, input.branch, ['  packages: write']), 'jobs:', '  image:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '', ...ghcrBuild()].join('\n'),
        needs: [],
      };
    case 'blank':
      return {
        key,
        path,
        content: [...header(input.name, input.branch), 'jobs:', '  build:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '', '      - name: Build', '        run: echo "Replace this step with your build and deploy commands."', ''].join('\n'),
        needs: [],
      };
    default:
      return { key, path, ...cloudTemplate(key, input) };
  }
}

export const LINT_CODES = ['empty', 'tooLarge', 'tab', 'noName', 'noTrigger', 'noJobs', 'noRunsOn', 'noDispatch', 'unpinned', 'secretEcho', 'idToken', 'markers'] as const;
export type LintCode = (typeof LINT_CODES)[number];

export interface LintIssue {
  code: LintCode;
  level: 'error' | 'warning' | 'info';
  line: number | null;
  detail: string | null;
}

function topKey(lines: readonly string[], pattern: RegExp): number | null {
  const index = lines.findIndex((line) => pattern.test(line));
  return index < 0 ? null : index + 1;
}

/** A sign-in to a cloud with a token GitHub makes for the job, which the job has to be allowed to ask for. */
function signsInWithoutKey(text: string): boolean {
  const uses = (action: string): boolean => new RegExp(`uses:\\s*["']?${action}@`).test(text);
  const names = (input: string): boolean => new RegExp(`^\\s*${input}\\s*:`, 'm').test(text);
  if (uses('google-github-actions/auth') && names('workload_identity_provider')) return true;
  if (uses('aws-actions/configure-aws-credentials') && names('role-to-assume') && !names('aws-access-key-id')) return true;
  return uses('azure/login') && names('client-id') && !names('creds');
}

const mayAskForToken = (text: string): boolean => /id-token\s*:\s*write/.test(text) || /^\s*permissions\s*:\s*write-all\b/m.test(text);

export function lintWorkflow(text: string): LintIssue[] {
  const issues: LintIssue[] = [];
  if (!text.trim()) return [{ code: 'empty', level: 'error', line: null, detail: null }];
  if (new TextEncoder().encode(text).length > WORKFLOW_MAX_BYTES) issues.push({ code: 'tooLarge', level: 'error', line: null, detail: null });
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
    if (indent.includes('\t')) issues.push({ code: 'tab', level: 'error', line: index + 1, detail: null });
    if (/^(<{7}|={7}|>{7})(\s|$)/.test(line)) issues.push({ code: 'markers', level: 'error', line: index + 1, detail: null });
    const uses = /^\s*-?\s*uses:\s*["']?([^"'\s#]+)["']?/.exec(line);
    if (uses && !uses[1].startsWith('./') && !uses[1].startsWith('docker://')) {
      const ref = uses[1].split('@')[1];
      if (!ref || /^(main|master|HEAD|latest)$/i.test(ref)) issues.push({ code: 'unpinned', level: 'warning', line: index + 1, detail: uses[1] });
    }
    if (/\becho\b[^#\n]*\$\{\{\s*secrets\./.test(line)) issues.push({ code: 'secretEcho', level: 'warning', line: index + 1, detail: null });
  });
  if (topKey(lines, /^name\s*:/) === null) issues.push({ code: 'noName', level: 'info', line: null, detail: null });
  const trigger = topKey(lines, /^(on|"on"|'on'|true)\s*:/);
  if (trigger === null) issues.push({ code: 'noTrigger', level: 'error', line: null, detail: null });
  if (topKey(lines, /^jobs\s*:/) === null) issues.push({ code: 'noJobs', level: 'error', line: null, detail: null });
  if (!lines.some((line) => /^\s+runs-on\s*:/.test(line) || /^\s+uses\s*:\s*\S+\/\.github\/workflows\//.test(line))) issues.push({ code: 'noRunsOn', level: 'warning', line: null, detail: null });
  if (trigger !== null && !/\bworkflow_dispatch\b/.test(text)) issues.push({ code: 'noDispatch', level: 'warning', line: trigger, detail: null });
  if (signsInWithoutKey(text) && !mayAskForToken(text)) issues.push({ code: 'idToken', level: 'error', line: null, detail: null });
  return issues;
}

export function blockingIssues(issues: readonly LintIssue[]): LintIssue[] {
  return issues.filter((issue) => issue.level === 'error');
}

export const BRANCH_NAME = /^(?!\/|.*(?:\/\/|\.\.|@\{|\\|\.lock$|\/$|\.$))[A-Za-z0-9._/-]{1,120}$/;

export function proposalBranch(path: string, now = Date.now()): string {
  const file = path.split('/').pop()?.replace(/\.ya?ml$/, '') ?? 'workflow';
  return `wizmoni/${slugOf(file)}-${now.toString(36)}`;
}

export const workflowSaveSchema = z.object({
  repositoryId: z.string().trim().min(1),
  path: z.string().trim().regex(WORKFLOW_PATH, 'delivery.workflow.error.path'),
  content: z.string().max(WORKFLOW_MAX_BYTES, 'delivery.workflow.error.tooLarge'),
  baseSha: z.string().trim().max(64).nullable().optional(),
  branch: z.string().trim().regex(BRANCH_NAME, 'delivery.error.ref'),
  mode: z.enum(['pull', 'direct']),
  message: z.string().trim().min(1, 'delivery.workflow.error.message').max(300),
  title: z.string().trim().max(200).default(''),
  body: z.string().trim().max(20_000).default(''),
  linkResourceId: z.string().trim().nullable().default(null),
});
export type WorkflowSaveInput = z.infer<typeof workflowSaveSchema>;

export const workflowDraftSchema = z.object({
  path: z.string(),
  content: z.string(),
  summary: z.string(),
  needs: z.array(z.object({ name: z.string(), kind: z.enum(['secret', 'variable']), purpose: z.string() })),
  setup: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type WorkflowDraft = z.infer<typeof workflowDraftSchema>;

export const WORKFLOW_DRAFT_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(workflowDraftSchema));

export const WORKFLOW_DRAFT_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"path": string, "content": string, "summary": string, "needs": [{"name": string, "kind": "secret"|"variable", "purpose": string}], "setup": string[], "warnings": string[]}`;

const LANGUAGE: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

export function workflowInstruction(language: OutputLanguage, editing: boolean): string {
  return [
    editing
      ? 'You change one GitHub Actions workflow file as the request in <request> asks. <current_workflow> holds the file as it is now; keep everything the request does not touch exactly as it is, including comments, step names and indentation.'
      : 'You write one new GitHub Actions workflow file that does what <request> asks, for the repository in <repository> and, when given, the server in <deploy_target>.',
    'Use only facts from <repository>, <existing_workflows>, <deploy_target> and <request>. Detect the build from the files listed in <repository> (for example package.json, go.mod, pyproject.toml, Dockerfile); when the build tool is unclear, choose the simplest step and say so in warnings.',
    'content is the complete YAML file, two-space indentation, no tabs. Pin every action to a released major version such as actions/checkout@v4, never to a branch. Prefer official actions from GitHub, Docker and the cloud provider over third-party ones.',
    'Always include workflow_dispatch so the team can start it by hand, and set the least permissions the jobs need. For Google Cloud use Workload Identity Federation (google-github-actions/auth with workload_identity_provider and service_account), for AWS a role assumed through OIDC (aws-actions/configure-aws-credentials with role-to-assume) and for Azure a federated credential (azure/login with client-id, tenant-id and subscription-id), each with id-token: write; never a JSON key, an access key or a client secret.',
    'Reference credentials only as ${{ secrets.NAME }} and settings as ${{ vars.NAME }}; never write a secret value, never echo one. needs lists every secret and variable the file reads, except GITHUB_TOKEN, with what it must hold.',
    `path: the file path under ${WORKFLOW_DIR}/; ${editing ? 'keep the path of the current file' : 'a short kebab-case file name ending in .yml that is not one of <existing_workflows>'}.`,
    'summary: what the workflow does and when it runs, in two or three sentences. setup: the steps the team must do before the first run, such as creating a secret or granting a role, in order. warnings: assumptions you made and anything risky, such as deploying on every push to the default branch.',
    `Write summary, purposes, setup and warnings in ${LANGUAGE[language]}; keep YAML, names and commands as they are.`,
  ].join('\n');
}

export function hostSummary(host: HostTarget): string {
  switch (host.type) {
    case 'cloud_run_service':
      return `Cloud Run service ${host.name} in project ${host.project}, region ${host.region}`;
    case 'cloud_run_worker_pool':
      return `Cloud Run worker pool ${host.name} in project ${host.project}, region ${host.region}`;
    case 'cloud_run_job':
      return `Cloud Run job ${host.name} in project ${host.project}, region ${host.region}`;
    case 'kubernetes':
      return `Kubernetes ${host.workload} ${host.name} in namespace ${host.namespace}, container ${host.container || host.name}`;
    case 'docker':
      return `Docker container ${host.container}${host.composeService ? `, compose service ${host.composeService}` : ''}${host.composeProject ? ` in compose project ${host.composeProject}` : ''}`;
    case 'gce':
      return `Compute Engine VM ${host.instance} in project ${host.project}, zone ${host.zone}`;
    case 'memorystore':
      return `Memorystore instance ${host.instance} in project ${host.project}, region ${host.region}`;
    case 'cloud_sql':
      return `Cloud SQL instance ${host.instance} in project ${host.project}`;
    default:
      return cloudSummary(host) ?? 'No known host';
  }
}

export function draftOf(draft: WorkflowDraft, fallbackPath: string): WorkflowDraft {
  const path = WORKFLOW_PATH.test(draft.path.trim()) ? draft.path.trim() : fallbackPath;
  return {
    ...draft,
    path,
    needs: draft.needs.filter((need) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(need.name) && need.name !== 'GITHUB_TOKEN').slice(0, 20),
    setup: draft.setup.slice(0, 12),
    warnings: draft.warnings.slice(0, 8),
  };
}
