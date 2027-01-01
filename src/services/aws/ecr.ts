import { awsRoleKeys } from './auth';
import { awsSend } from './send';

export interface ImageLogin {
  username: string;
  password: string;
  expiresAt: string | null;
}

/** All a login may do, whatever else the role allows: sign in and read images. */
const READ_IMAGES = {
  Version: '2012-10-17',
  Statement: [{ Effect: 'Allow', Action: ['ecr:GetAuthorizationToken', 'ecr:BatchCheckLayerAvailability', 'ecr:BatchGetImage', 'ecr:GetDownloadUrlForLayer', 'ecr:BatchImportUpstreamImage'], Resource: '*' }],
};

interface Authorization {
  authorizationData?: { authorizationToken?: string; expiresAt?: number }[];
}

/** A login for the registry of a region, made with a role that is taken on for it alone. */
export async function ecrLogin(credentialId: string | null, region: string, role: string): Promise<ImageLogin | null> {
  const keys = await awsRoleKeys(credentialId, role, READ_IMAGES);
  const answer = await awsSend(keys, {
    host: 'api.ecr',
    service: 'ecr',
    region,
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AmazonEC2ContainerRegistry_V20150921.GetAuthorizationToken' },
    body: '{}',
  });
  const found = (JSON.parse(new TextDecoder().decode(answer.bytes)) as Authorization).authorizationData?.[0];
  const [username, ...rest] = Buffer.from(found?.authorizationToken ?? '', 'base64').toString('utf8').split(':');
  const password = rest.join(':');
  return username && password ? { username, password, expiresAt: found?.expiresAt ? new Date(found.expiresAt * 1000).toISOString() : null } : null;
}
