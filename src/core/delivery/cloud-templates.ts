import type { HostTarget } from '@/core/hosts/target';
import { azureSiteId } from '../azure/places';
import type { TemplateInput, TemplateNeed } from './template-parts';
import { header, quote } from './template-parts';

export const CLOUD_TEMPLATE_KEYS = ['ecsService', 'ecsTask', 'lambda', 'eks', 'containerApp', 'containerAppJob', 'appService', 'aks'] as const;
export type CloudTemplateKey = (typeof CLOUD_TEMPLATE_KEYS)[number];

const AWS_NEEDS: TemplateNeed[] = [
  { name: 'AWS_DEPLOY_ROLE', kind: 'secret' },
  { name: 'ECR_IMAGE', kind: 'variable' },
];

const AZURE_NEEDS: TemplateNeed[] = [
  { name: 'AZURE_CLIENT_ID', kind: 'secret' },
  { name: 'AZURE_TENANT_ID', kind: 'secret' },
  { name: 'AZURE_SUBSCRIPTION_ID', kind: 'secret' },
  { name: 'ACR_IMAGE', kind: 'variable' },
];

const AWS_SIGN_IN = [
  '      - uses: aws-actions/configure-aws-credentials@v6',
  '        with:',
  '          role-to-assume: ${{ secrets.AWS_DEPLOY_ROLE }}',
  '          aws-region: ${{ env.AWS_REGION }}',
  '',
  '      - uses: aws-actions/amazon-ecr-login@v2',
  '',
];

const AZURE_SIGN_IN = [
  '      - uses: azure/login@v3',
  '        with:',
  '          client-id: ${{ secrets.AZURE_CLIENT_ID }}',
  '          tenant-id: ${{ secrets.AZURE_TENANT_ID }}',
  '          subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}',
  '',
  '      - name: Log in to the container registry',
  '        run: az acr login --name "${IMAGE%%.*}"',
  '',
];

const BUILD = [
  '      - name: Build and push the image',
  '        run: |',
  '          docker build -t "${IMAGE}:${GITHUB_SHA}" .',
  '          docker push "${IMAGE}:${GITHUB_SHA}"',
  '',
];

const ROLL_OUT = [
  '      - name: Roll out',
  '        run: |',
  '          kubectl -n "${NAMESPACE}" set image "${WORKLOAD}" "${CONTAINER}=${IMAGE}:${GITHUB_SHA}"',
  '          kubectl -n "${NAMESPACE}" rollout status "${WORKLOAD}" --timeout=10m',
  '',
];

const RENDER = [
  '      - id: task',
  '        uses: aws-actions/amazon-ecs-render-task-definition@v1',
  '        with:',
  '          task-definition: task-definition.json',
  '          container-name: ${{ vars.ECS_CONTAINER }}',
  '          image: ${{ env.IMAGE }}:${{ github.sha }}',
  '',
];

function deployJob(input: TemplateInput, env: [string, string][], steps: string[]): string {
  return [
    ...header(input.name, input.branch, ['  id-token: write']),
    'env:',
    ...env.map(([name, value]) => `  ${name}: ${value.startsWith('${{') ? value : quote(value)}`),
    '',
    'jobs:',
    '  deploy:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '',
    ...steps,
  ].join('\n');
}

const awsPlace = (host: HostTarget) => ('region' in host && 'cluster' in host ? { region: host.region, cluster: host.cluster, name: host.name } : { region: '', cluster: '', name: '' });
const azurePlace = (host: HostTarget) => ('group' in host ? { subscription: host.subscription, group: host.group, name: host.name } : { subscription: '', group: '', name: '' });
const workload = (host: HostTarget) => (host.type === 'kubernetes' ? host : { namespace: 'default', workload: 'deployment' as const, name: 'my-app', container: 'app' });

export function cloudTemplate(key: CloudTemplateKey, input: TemplateInput): { content: string; needs: TemplateNeed[] } {
  const aws = awsPlace(input.host);
  const azure = azurePlace(input.host);
  const region: [string, string] = ['AWS_REGION', aws.region || 'eu-central-1'];
  const ecr: [string, string] = ['IMAGE', '${{ vars.ECR_IMAGE }}'];
  const acr: [string, string] = ['IMAGE', '${{ vars.ACR_IMAGE }}'];
  const group: [string, string] = ['RESOURCE_GROUP', azure.group || 'my-resource-group'];
  const kube = workload(input.host);
  const kubeEnv: [string, string][] = [
    ['NAMESPACE', kube.namespace],
    ['WORKLOAD', `${kube.workload}/${kube.name}`],
    ['CONTAINER', kube.container || kube.name],
  ];
  switch (key) {
    case 'ecsService':
      return {
        content: deployJob(
          input,
          [region, ['CLUSTER', aws.cluster || 'default'], ['SERVICE', aws.name || 'my-service'], ecr],
          [
            ...AWS_SIGN_IN,
            ...BUILD,
            '      - name: Read the task definition that runs now',
            '        run: |',
            '          RUNNING="$(aws ecs describe-services --cluster "${CLUSTER}" --services "${SERVICE}" --query \'services[0].taskDefinition\' --output text)"',
            '          aws ecs describe-task-definition --task-definition "${RUNNING}" --query taskDefinition > task-definition.json',
            '',
            ...RENDER,
            '      - uses: aws-actions/amazon-ecs-deploy-task-definition@v2',
            '        with:',
            '          task-definition: ${{ steps.task.outputs.task-definition }}',
            '          cluster: ${{ env.CLUSTER }}',
            '          service: ${{ env.SERVICE }}',
            '          wait-for-service-stability: true',
            '',
          ],
        ),
        needs: [...AWS_NEEDS, { name: 'ECS_CONTAINER', kind: 'variable' }],
      };
    case 'ecsTask':
      return {
        content: deployJob(
          input,
          [region, ['FAMILY', aws.name || 'my-task'], ecr],
          [
            ...AWS_SIGN_IN,
            ...BUILD,
            '      - name: Read the latest task definition',
            '        run: aws ecs describe-task-definition --task-definition "${FAMILY}" --query taskDefinition > task-definition.json',
            '',
            ...RENDER,
            '      - uses: aws-actions/amazon-ecs-deploy-task-definition@v2',
            '        with:',
            '          task-definition: ${{ steps.task.outputs.task-definition }}',
            '',
          ],
        ),
        needs: [...AWS_NEEDS, { name: 'ECS_CONTAINER', kind: 'variable' }],
      };
    case 'lambda':
      return {
        content: deployJob(
          input,
          [region, ['FUNCTION', aws.name || 'my-function'], ecr],
          [
            ...AWS_SIGN_IN,
            ...BUILD,
            '      - name: Deploy the function',
            '        run: |',
            '          aws lambda update-function-code --function-name "${FUNCTION}" --image-uri "${IMAGE}:${GITHUB_SHA}" --query LastUpdateStatus --output text',
            '          aws lambda wait function-updated-v2 --function-name "${FUNCTION}"',
            '          aws lambda publish-version --function-name "${FUNCTION}" --description "${GITHUB_SHA}" --query Version --output text',
            '',
          ],
        ),
        needs: AWS_NEEDS,
      };
    case 'eks':
      return {
        content: deployJob(input, [['AWS_REGION', '${{ vars.AWS_REGION }}'], ...kubeEnv, ecr], [...AWS_SIGN_IN, ...BUILD, '      - name: Read the cluster credentials', '        run: aws eks update-kubeconfig --name "${{ vars.EKS_CLUSTER }}" --region "${AWS_REGION}"', '', ...ROLL_OUT]),
        needs: [...AWS_NEEDS, { name: 'AWS_REGION', kind: 'variable' }, { name: 'EKS_CLUSTER', kind: 'variable' }],
      };
    case 'containerApp':
      return {
        content: deployJob(input, [group, ['APP', azure.name || 'my-app'], acr], [...AZURE_SIGN_IN, ...BUILD, '      - name: Deploy a new revision', '        run: az containerapp update --name "${APP}" --resource-group "${RESOURCE_GROUP}" --image "${IMAGE}:${GITHUB_SHA}" --output none', '']),
        needs: AZURE_NEEDS,
      };
    case 'containerAppJob':
      return {
        content: deployJob(input, [group, ['JOB', azure.name || 'my-job'], acr], [...AZURE_SIGN_IN, ...BUILD, '      - name: Point the job at the image', '        run: az containerapp job update --name "${JOB}" --resource-group "${RESOURCE_GROUP}" --image "${IMAGE}:${GITHUB_SHA}" --output none', '']),
        needs: AZURE_NEEDS,
      };
    case 'appService': {
      const [app, slot] = azure.name.split('/');
      return {
        content: deployJob(
          input,
          [group, ['APP', app || 'my-app'], ...(slot ? ([['SLOT', slot]] as [string, string][]) : []), acr],
          [...AZURE_SIGN_IN, ...BUILD, '      - name: Run the app from the image', `        run: az webapp config container set --name "\${APP}"${slot ? ' --slot "${SLOT}"' : ''} --resource-group "\${RESOURCE_GROUP}" --container-image-name "\${IMAGE}:\${GITHUB_SHA}" --output none`, ''],
        ),
        needs: AZURE_NEEDS,
      };
    }
    case 'aks':
      return {
        content: deployJob(
          input,
          [...kubeEnv, acr],
          [...AZURE_SIGN_IN, ...BUILD, '      - uses: azure/aks-set-context@v5', '        with:', '          resource-group: ${{ vars.AKS_RESOURCE_GROUP }}', '          cluster-name: ${{ vars.AKS_CLUSTER }}', '', ...ROLL_OUT],
        ),
        needs: [...AZURE_NEEDS, { name: 'AKS_CLUSTER', kind: 'variable' }, { name: 'AKS_RESOURCE_GROUP', kind: 'variable' }],
      };
  }
}

export function cloudTemplatesFor(host: HostTarget): CloudTemplateKey[] {
  switch (host.type) {
    case 'aws_ecs':
      return ['ecsService'];
    case 'aws_ecs_task':
      return ['ecsTask'];
    case 'aws_lambda':
      return ['lambda'];
    case 'azure_container_app':
      return ['containerApp'];
    case 'azure_container_job':
      return ['containerAppJob'];
    case 'azure_app_service':
      return ['appService'];
    default:
      return [];
  }
}

const AWS_NOUN = { aws_ec2: 'Amazon EC2 instance', aws_ecs: 'Amazon ECS service', aws_ecs_task: 'Amazon ECS task definition', aws_lambda: 'AWS Lambda function', aws_rds: 'Amazon RDS database', aws_elasticache: 'Amazon ElastiCache cache' };
const AZURE_NOUN = { azure_vm: 'Azure virtual machine', azure_container_app: 'Azure container app', azure_container_job: 'Azure Container Apps job', azure_app_service: 'Azure App Service app', azure_postgres: 'Azure Database for PostgreSQL server', azure_redis: 'Azure Redis cache' };

/** A workload of AWS or Azure in one English sentence for Claude. */
export function cloudSummary(host: HostTarget): string | null {
  if ('cluster' in host) return `${AWS_NOUN[host.type]} ${host.name}${host.cluster && host.type.startsWith('aws_ecs') ? ` in cluster ${host.cluster}` : ''}, region ${host.region}`;
  if ('group' in host) return `${AZURE_NOUN[host.type]} ${host.name} in resource group ${host.group}, subscription ${host.subscription}${host.type === 'azure_app_service' ? ` (${azureSiteId(host)})` : ''}`;
  return null;
}
