export const AWS_REGION = /^(?:us|eu|ap|sa|ca|me|af|il|mx|cn|us-gov|eu-isoe|us-iso|us-isob)-[a-z]+(?:-[a-z]+)?-\d{1,2}$/;
export const AWS_ACCOUNT = /^\d{12}$/;
export const AWS_ROLE = /^arn:aws(?:-[a-z-]+)?:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/;
export const AWS_KEY_ID = /^(?:AKIA|ASIA)[A-Z0-9]{12,124}$/;

export const AWS_REGIONS = [
  'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'ca-west-1', 'mx-central-1', 'sa-east-1',
  'eu-central-1', 'eu-central-2', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-north-1', 'eu-south-1', 'eu-south-2',
  'il-central-1', 'me-central-1', 'me-south-1', 'af-south-1',
  'ap-east-1', 'ap-east-2', 'ap-south-1', 'ap-south-2', 'ap-northeast-1', 'ap-northeast-2', 'ap-northeast-3', 'ap-southeast-1', 'ap-southeast-2', 'ap-southeast-3', 'ap-southeast-4', 'ap-southeast-5', 'ap-southeast-7',
] as const;

export function awsPartition(region: string): 'aws' | 'aws-cn' | 'aws-us-gov' {
  if (region.startsWith('cn-')) return 'aws-cn';
  return region.startsWith('us-gov-') ? 'aws-us-gov' : 'aws';
}

export function awsDomain(region: string): string {
  return region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com';
}

const HOME_REGION = { aws: 'us-east-1', 'aws-cn': 'cn-north-1', 'aws-us-gov': 'us-gov-west-1' } as const;

/** The region where the services without a region of their own are signed for (IAM, CloudFront, billing). */
export function awsHome(region: string): string {
  return HOME_REGION[awsPartition(region)];
}

export interface Arn {
  service: string;
  region: string;
  account: string;
  resource: string;
}

export function readArn(value: string): Arn | null {
  const [arn, , service, region, account, ...rest] = value.split(':');
  return arn === 'arn' && rest.length ? { service, region, account, resource: rest.join(':') } : null;
}

/** The last part of an ARN or a path: `arn:aws:ecs:…:cluster/shop` and `shop` both give `shop`. */
export function arnName(value: string | null | undefined): string {
  if (!value) return '';
  const resource = readArn(value)?.resource ?? value;
  return resource.slice(resource.lastIndexOf('/') + 1);
}

const CONSOLE = { aws: 'console.aws.amazon.com', 'aws-cn': 'console.amazonaws.cn', 'aws-us-gov': 'console.amazonaws-us-gov.com' } as const;

export function awsConsole(region: string, path: string): string {
  const host = CONSOLE[awsPartition(region)];
  return `https://${awsPartition(region) === 'aws' ? `${region}.` : ''}${host}/${path}`;
}
