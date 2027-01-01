import type { HostTarget } from '@/core/hosts/target';
import { omit } from '@/core/objects/omit';
import { ec2Instance } from '@/services/aws/ec2';
import { ecsService, taskDefinition } from '@/services/aws/ecs';
import { elasticacheInstance } from '@/services/aws/elasticache';
import { lambdaFunction } from '@/services/aws/lambda';
import { rdsNamed } from '@/services/aws/rds';
import { planOf, siteConfig, webSite } from '@/services/azure/app-service';
import { containerApp } from '@/services/azure/container-apps';
import { containerJob } from '@/services/azure/container-jobs';
import { flexibleServer } from '@/services/azure/postgres';
import { azureRedisInstance } from '@/services/azure/redis';
import { azureVm } from '@/services/azure/vm';
import { cloudSql } from '@/services/gcp/cloud-sql';

/** What a cloud says about one of its resources, as it says it. Values of environment variables are still in it: whoever shows or stores it masks them. */
export async function describeCloud(credentialId: string | null, host: HostTarget): Promise<unknown> {
  switch (host.type) {
    case 'cloud_sql':
      return cloudSql(credentialId, host);
    case 'aws_ec2':
      return ec2Instance({ credentialId, region: host.region }, host);
    case 'aws_ecs': {
      const place = { credentialId, region: host.region };
      const service = await ecsService(place, host);
      return { service: omit(service, 'events'), taskDefinition: service.taskDefinition ? (await taskDefinition(place, service.taskDefinition)).definition : null };
    }
    case 'aws_ecs_task':
      return (await taskDefinition({ credentialId, region: host.region }, host.name)).definition;
    case 'aws_lambda':
      return omit(await lambdaFunction({ credentialId, region: host.region }, host), 'Code');
    case 'aws_rds':
      return rdsNamed({ credentialId, region: host.region }, host.name);
    case 'aws_elasticache':
      return elasticacheInstance(credentialId, host);
    case 'azure_vm':
      return azureVm(credentialId, host);
    case 'azure_container_app':
      return containerApp(credentialId, host);
    case 'azure_container_job':
      return containerJob(credentialId, host);
    case 'azure_app_service': {
      const site = await webSite(credentialId, host);
      const [config, plan] = await Promise.all([siteConfig(credentialId, host), planOf(credentialId, site)]);
      return { site, config, plan };
    }
    case 'azure_postgres':
      return flexibleServer(credentialId, host);
    case 'azure_redis':
      return azureRedisInstance(credentialId, host);
    default:
      throw new Error('The resource does not run on a cloud wizmoni can describe.');
  }
}
