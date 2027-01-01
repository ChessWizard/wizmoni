import { xmlList, xmlNumber, xmlText, xmlTexts } from '@/core/aws/xml';
import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsQuery } from './client';

/** The load balancer in front of a target group, with the names CloudWatch knows both by. */
export interface Balancer {
  arn: string;
  type: string;
  url: string | null;
  metricName: string;
  targetGroup: string;
  /** Whether it sends requests to other target groups too, so that its own errors are not only this one's. */
  shared: boolean;
  securityGroups: string[];
  internetFacing: boolean;
}

/** `arn:…:loadbalancer/app/shop/50dc` → `app/shop/50dc`; `arn:…:targetgroup/shop/73e2` → `targetgroup/shop/73e2`. */
export function balancerMetricName(arn: string): string {
  const resource = arn.split(':').slice(5).join(':');
  return resource.startsWith('loadbalancer/') ? resource.slice('loadbalancer/'.length) : resource;
}

async function find(place: AwsPlace, targetGroupArn: string): Promise<Balancer | null> {
  const [group] = xmlList(await awsQuery(place, 'elb', 'DescribeTargetGroups', { TargetGroupArns: [targetGroupArn] }), 'TargetGroups');
  const [arn] = xmlTexts(group, 'LoadBalancerArns');
  if (!arn) return null;
  const [[balancer], listeners, groups] = await Promise.all([
    awsQuery(place, 'elb', 'DescribeLoadBalancers', { LoadBalancerArns: [arn] }).then((found) => xmlList(found, 'LoadBalancers')),
    awsQuery(place, 'elb', 'DescribeListeners', { LoadBalancerArn: arn })
      .then((found) => xmlList(found, 'Listeners'))
      .catch(() => []),
    awsQuery(place, 'elb', 'DescribeTargetGroups', { LoadBalancerArn: arn })
      .then((found) => xmlList(found, 'TargetGroups').length)
      .catch(() => 2),
  ]);
  const host = xmlText(balancer, 'DNSName');
  const secure = listeners.find((item) => ['HTTPS', 'TLS'].includes(xmlText(item, 'Protocol')));
  const chosen = secure ?? listeners[0];
  const port = xmlNumber(chosen, 'Port');
  const scheme = secure ? 'https' : 'http';
  const usual = port === null || port === (secure ? 443 : 80);
  return {
    arn,
    type: xmlText(balancer, 'Type'),
    url: host ? `${scheme}://${host}${usual ? '' : `:${port}`}` : null,
    metricName: balancerMetricName(arn),
    targetGroup: balancerMetricName(targetGroupArn),
    shared: groups > 1,
    securityGroups: xmlTexts(balancer, 'SecurityGroups'),
    internetFacing: xmlText(balancer, 'Scheme') === 'internet-facing',
  };
}

/** Balancers change rarely, so one is looked up once an hour. */
export function balancerOf(place: AwsPlace, targetGroupArn: string): Promise<Balancer | null> {
  return cachedFor(`aws:lb:${place.credentialId}:${targetGroupArn}`, 60 * 60_000, () => find(place, targetGroupArn));
}
