import { describe, expect, it } from 'vitest';
import type { XmlElement } from '@/core/aws/xml';
import { parseXml, xmlList } from '@/core/aws/xml';
import { awsGuards, awsScope, credentialIssues, credentialRows, databaseIssues, detectorIssues, eksIssues, groupIssues, guardDutyIssues, hubIssues, instanceIssues, roleIssues, s3Issues, trailIssues, usersToCheck } from '@/core/cloudsec/aws';
import { aksIssues, alertIssues, assessmentIssues, assignmentIssues, azureScope, defenderIssues, loggingIssues, nsgIssues, nsgPorts, openRules, serverIssues, storageIssues, vaultIssues, webAppIssues } from '@/core/cloudsec/azure';
import type { NetworkGroup, NsgRule } from '@/core/cloudsec/azure';
import { securityEventKind, securityEvents } from '@/core/cloudsec/events';
import { awsMachineKey, awsNetwork, azureNetwork, exposureLinks } from '@/core/cloudsec/exposure';
import { accountKeyIssues, adviceIssues, apiKeyIssues, auditIssues, bucketIssues, clusterIssues, firewallIssues, gcpGuards, idleAccountIssues, policyIssues, sccIssues, sqlIssues } from '@/core/cloudsec/gcp';
import type { IamRecommendation } from '@/core/cloudsec/gcp';
import type { CloudIssue } from '@/core/cloudsec/model';
import { areaOfCloudRule, bySeverity, CLOUD_AREAS, CLOUD_RULES } from '@/core/cloudsec/model';
import { isRepairId, notedCommand, REPAIR_WORDS, repairCommand, repairFacts, REPAIRS } from '@/core/cloudsec/repairs';
import { exposuresOf } from '@/core/security/ports';

const NOW = Date.parse('2026-12-30T12:00:00Z');
const daysAgo = (days: number): string => new Date(NOW - days * 86_400_000).toISOString();
const short = (issues: readonly CloudIssue[]): string[] => issues.map((issue) => `${issue.rule} ${issue.severity} ${issue.name}`);
const repairs = (issue: CloudIssue | undefined): string[] => (issue?.repairs ?? []).map((repair) => repair.id);
const items = (body: string): XmlElement[] => xmlList(parseXml(`<r><set>${body}</set></r>`), 'r', 'set');

describe('Google Cloud', () => {
  const project = 'acme-shop';

  it('tells roles for everyone, full rights of programs and ways to act as others, and leaves the agents of Google alone', () => {
    const issues = policyIssues(project, {
      bindings: [
        { role: 'roles/run.invoker', members: ['allUsers', 'user:wizard@acme.example'] },
        { role: 'roles/editor', members: ['serviceAccount:ci@acme-shop.iam.gserviceaccount.com', 'serviceAccount:123@cloudservices.gserviceaccount.com', 'serviceAccount:service-1@gcp-sa-pubsub.iam.gserviceaccount.com'] },
        { role: 'roles/iam.serviceAccountTokenCreator', members: ['group:dev@acme.example'], condition: { title: 'Until March', expression: 'request.time < x' } },
        { role: 'roles/storage.admin', members: ['user:someone@gmail.com'] },
        { role: 'roles/viewer', members: ['user:other@gmail.com'] },
      ],
    });
    expect(short(issues)).toEqual(['identity.public CRIT allUsers', 'identity.wide WARN ci@acme-shop.iam.gserviceaccount.com', 'identity.impersonate WARN dev@acme.example', 'identity.outside WARN someone@gmail.com', 'identity.outside INFO other@gmail.com']);
    expect(issues[0].params).toEqual({ name: 'allUsers', role: 'roles/run.invoker' });
    expect(issues[0].repairs).toEqual([{ id: 'gcp.iam.remove', args: { role: 'roles/run.invoker', member: 'allUsers', condition: '' } }]);
    expect(issues[2].repairs[0].args.condition).toBe('request.time < x');
    expect(issues[2].facts.find((fact) => fact.label === 'state')?.value).toBe('Until March');
  });

  it('counts owners only when there are many', () => {
    const owners = (count: number) => policyIssues(project, { bindings: [{ role: 'roles/owner', members: Array.from({ length: count }, (_, index) => `user:p${index}@acme.example`) }] });
    expect(owners(3)).toEqual([]);
    expect(owners(4)[0]).toMatchObject({ rule: 'identity.admins', params: { count: 4 }, repairs: [] });
  });

  it('says when reading is not recorded and who is left out', () => {
    expect(short(auditIssues(project, {}))).toEqual(['logging.data_off INFO acme-shop']);
    const complete = { auditConfigs: [{ service: 'allServices', auditLogConfigs: [{ logType: 'DATA_READ' }, { logType: 'DATA_WRITE', exemptedMembers: ['user:wizard@acme.example'] }] }] };
    expect(auditIssues(project, complete)).toMatchObject([{ rule: 'logging.exempted', params: { count: 1 } }]);
  });

  it('turns the advice of Google into a repair, but only for roles on the project itself', () => {
    const advice = (resource: string): IamRecommendation => ({
      name: 'projects/1/locations/global/recommenders/google.iam.policy.Recommender/recommendations/r1',
      etag: 'e1',
      priority: 'P2',
      content: {
        operationGroups: [
          {
            operations: [
              { action: 'add', path: '/iamPolicy/bindings/*/members/-', resource, value: 'user:wizard@acme.example', pathFilters: { '/iamPolicy/bindings/*/role': 'roles/storage.objectViewer' } },
              { action: 'remove', path: '/iamPolicy/bindings/*/members/*', resource, pathFilters: { '/iamPolicy/bindings/*/role': 'roles/editor', '/iamPolicy/bindings/*/members/*': 'user:wizard@acme.example', '/iamPolicy/bindings/*/condition/expression': '' } },
            ],
          },
        ],
      },
    });
    const [issue] = adviceIssues(project, [advice('//cloudresourcemanager.googleapis.com/projects/acme-shop')]);
    expect(issue).toMatchObject({ rule: 'identity.unused', severity: 'WARN', params: { role: 'roles/editor', instead: 'roles/storage.objectViewer', advice: 'msg:cloudsec.advice.smaller' } });
    expect(issue.repairs).toEqual([{ id: 'gcp.iam.replace', args: { role: 'roles/editor', member: 'user:wizard@acme.example', condition: '', instead: 'roles/storage.objectViewer', advice: expect.stringContaining('recommendations/r1'), etag: 'e1' } }]);
    expect(adviceIssues(project, [advice('//cloudresourcemanager.googleapis.com/folders/9')])[0].repairs).toEqual([]);
    expect(adviceIssues(project, [{ ...advice('//cloudresourcemanager.googleapis.com/projects/acme-shop'), stateInfo: { state: 'SUCCEEDED' } }])).toEqual([]);
  });

  it('tells unused, old and leftover keys apart and says nothing about use it could not read', () => {
    const key = (id: string, days: number, disabled = false) => ({ email: 'ci@acme-shop.iam.gserviceaccount.com', key: { name: `projects/acme-shop/serviceAccounts/x/keys/${id}`, validAfterTime: daysAgo(days), disabled } });
    const keys = [key('aaaaaaaa11', 200), key('bbbbbbbb22', 200), key('cccccccc33', 10), key('dddddddd44', 60, true), key('eeeeeeee55', 50)];
    expect(short(accountKeyIssues(project, keys, new Set(['aaaaaaaa11']), 90, NOW))).toEqual(['keys.old WARN aaaaaaaa…', 'keys.unused WARN bbbbbbbb…', 'keys.leftover INFO dddddddd…', 'keys.unused WARN eeeeeeee…']);
    expect(short(accountKeyIssues(project, keys, null, 90, NOW))).toEqual(['keys.old WARN aaaaaaaa…', 'keys.old WARN bbbbbbbb…', 'keys.leftover INFO dddddddd…']);
    expect(repairs(accountKeyIssues(project, keys, null, 90, NOW)[2])).toEqual(['gcp.key.delete']);
  });

  it('finds idle accounts and API keys without limits', () => {
    const insight = (email: string) => ({ insightSubtype: 'SERVICE_ACCOUNT_USAGE', stateInfo: { state: 'ACTIVE' }, observationPeriod: '7776000s', content: { email, lastAuthenticatedTime: daysAgo(120) } });
    expect(idleAccountIssues(project, [insight('old@x'), insight('off@x')], [{ email: 'off@x', disabled: true }, { email: 'old@x', displayName: 'Old importer' }])).toMatchObject([{ rule: 'keys.idle_account', name: 'old@x', params: { days: 90 } }]);
    const open = { name: 'projects/1/locations/global/keys/k1', displayName: 'Maps' };
    expect(short(apiKeyIssues(project, [open, { ...open, name: 'x/k2', restrictions: { apiTargets: [{ service: 'maps' }] } }, { ...open, name: 'x/k3', restrictions: { serverKeyRestrictions: { allowedIps: ['1.2.3.4'] } } }]))).toEqual(['keys.api_open WARN Maps']);
  });

  it('weighs an open rule by what is behind it', () => {
    const rule = (over: object) => ({ name: 'allow-db', network: 'https://x/global/networks/default', sourceRanges: ['0.0.0.0/0'], targetTags: ['db'], allowed: [{ IPProtocol: 'tcp', ports: ['5432'] }], ...over });
    const machine = { name: 'db-1', zone: 'z', tags: { items: ['db'] }, networkInterfaces: [{ network: 'https://x/global/networks/default', accessConfigs: [{ natIP: '198.51.100.7' }] }] };
    const [reached] = firewallIssues(project, [rule({})], [machine]);
    expect(reached).toMatchObject({ rule: 'network.admin_open', severity: 'WARN', params: { ports: '5432', behind: 'msg:cloudsec.behind.some', reached: 1 } });
    expect(repairs(reached)).toEqual(['gcp.firewall.narrow', 'gcp.firewall.disable']);
    expect(firewallIssues(project, [rule({})], [])[0]).toMatchObject({ severity: 'INFO', params: { behind: 'msg:cloudsec.behind.none' } });
    expect(firewallIssues(project, [rule({})], null)[0]).toMatchObject({ severity: 'WARN', params: { behind: 'msg:cloudsec.behind.unknown' } });
    expect(firewallIssues(project, [rule({ allowed: [{ IPProtocol: 'all' }] })], [machine])[0]).toMatchObject({ rule: 'network.all_open', severity: 'CRIT' });
    expect(firewallIssues(project, [rule({ allowed: [{ IPProtocol: 'tcp', ports: ['443'] }] }), rule({ disabled: true }), rule({ direction: 'EGRESS' }), rule({ sourceRanges: ['10.0.0.0/8'] })], [machine])).toEqual([]);
  });

  it('reads buckets, databases and clusters', () => {
    const bucket = (role: string, prevention = false) => ({ name: 'acme-files', prevention, bindings: [{ role, members: ['allUsers'] }] });
    expect(bucketIssues(project, [bucket('roles/storage.objectViewer')])[0]).toMatchObject({ severity: 'WARN', params: { access: 'msg:cloudsec.access.read' } });
    expect(bucketIssues(project, [bucket('roles/storage.objectAdmin')])[0]).toMatchObject({ severity: 'CRIT', params: { access: 'msg:cloudsec.access.write' } });
    expect(bucketIssues(project, [bucket('roles/storage.objectAdmin', true)])).toEqual([]);

    const open = { name: 'shop', region: 'europe-west1', settings: { ipConfiguration: { ipv4Enabled: true, authorizedNetworks: [{ value: '0.0.0.0/0' }] } } };
    expect(short(sqlIssues(project, [open]))).toEqual(['data.database_open CRIT shop', 'data.database_plain WARN shop', 'data.database_backups WARN shop', 'data.database_protection INFO shop']);
    const closed = { name: 'shop', settings: { deletionProtectionEnabled: true, backupConfiguration: { enabled: true }, ipConfiguration: { ipv4Enabled: true, sslMode: 'ENCRYPTED_ONLY', authorizedNetworks: [{ value: '198.51.100.0/24' }] } } };
    expect(sqlIssues(project, [closed])).toEqual([]);
    expect(sqlIssues(project, [{ name: 'copy', instanceType: 'READ_REPLICA_INSTANCE', settings: {} }])).toEqual([]);

    expect(short(clusterIssues(project, [{ name: 'shop', location: 'europe-west1', legacyAbac: { enabled: true } }]))).toEqual(['compute.cluster_open WARN shop', 'compute.cluster_legacy CRIT shop']);
    expect(clusterIssues(project, [{ name: 'a', masterAuthorizedNetworksConfig: { enabled: true, cidrBlocks: [{ cidrBlock: '198.51.100.0/24' }] } }, { name: 'b', privateClusterConfig: { enablePrivateEndpoint: true } }, { name: 'c', controlPlaneEndpointsConfig: { ipEndpointsConfig: { enabled: true, enablePublicEndpoint: false } } }])).toEqual([]);
  });

  it('repeats the findings of Security Command Center in full and offers to close only threats', () => {
    const steps = 'Step. '.repeat(800);
    const finding = { name: 'projects/1/sources/2/locations/global/findings/f1', category: 'PUBLIC_BUCKET_ACL', severity: 'HIGH', findingClass: 'MISCONFIGURATION', description: 'A bucket is public.', nextSteps: steps, resourceName: '//storage.googleapis.com/acme-files' };
    const [issue, threat] = sccIssues(project, [{ finding, resource: { displayName: 'acme-files' } }, { finding: { ...finding, name: 'f2', findingClass: 'THREAT' } }]);
    expect(issue).toMatchObject({ severity: 'WARN', name: 'acme-files', params: { title: 'Public bucket acl' } });
    expect(String(issue.facts.find((fact) => fact.label === 'description')?.value)).toContain(steps.trim());
    expect(repairs(issue)).toEqual(['gcp.finding.mute']);
    expect(threat.severity).toBe('CRIT');
    expect(repairs(threat)).toEqual(['gcp.finding.close', 'gcp.finding.mute']);
  });

  it('knows which guardrails are on, off or unreadable', () => {
    expect(gcpGuards([{ id: 'a', policy: { spec: { rules: [{ enforce: true }] } } }, { id: 'b', policy: { spec: {} } }, { id: 'c', policy: null }])).toEqual([
      { id: 'a', on: true, repair: null },
      { id: 'b', on: false, repair: { id: 'gcp.guard.on', args: { guard: 'b' } } },
      { id: 'c', on: null, repair: null },
    ]);
  });
});

describe('AWS', () => {
  const at = awsScope('123456789012', 'eu-central-1');
  const HEAD = 'user,arn,user_creation_time,password_enabled,password_last_used,password_last_changed,password_next_rotation,mfa_active,access_key_1_active,access_key_1_last_rotated,access_key_1_last_used_date,access_key_1_last_used_region,access_key_1_last_used_service,access_key_2_active,access_key_2_last_rotated,access_key_2_last_used_date,access_key_2_last_used_region,access_key_2_last_used_service';
  const line = (user: string, { password = 'false', mfa = 'false', key = '', used = 'N/A' }: { password?: string; mfa?: string; key?: string; used?: string }) => [user, `arn:aws:iam::123456789012:user/${user}`, daysAgo(400), password, 'N/A', 'N/A', 'N/A', mfa, key ? 'true' : 'false', key || 'N/A', used, 'N/A', 'N/A', 'false', 'N/A', 'N/A', 'N/A', 'N/A'].join(',');

  it('reads the credential report, also for a user whose name holds a comma', () => {
    const rows = credentialRows([HEAD, line('<root_account>', { password: 'not_supported' }), line('wizard,b', { password: 'true', mfa: 'true', key: daysAgo(100), used: daysAgo(2) })].join('\n'));
    expect(rows).toEqual([
      { user: '<root_account>', password: false, mfa: false, keys: [] },
      { user: 'wizard,b', password: true, mfa: true, keys: [{ created: daysAgo(100), lastUsed: daysAgo(2) }] },
    ]);
  });

  it('checks the root user, second steps, keys and administrators', () => {
    const rows = credentialRows(
      [HEAD, line('<root_account>', { key: daysAgo(900), used: daysAgo(1) }), line('wizard', { password: 'true' }), line('boss', { password: 'true' }), line('deploy', { key: daysAgo(200), used: daysAgo(1) }), line('old', { key: daysAgo(300), used: daysAgo(200) }), line('new', { key: daysAgo(20), used: daysAgo(1) })].join('\n'),
    );
    expect(usersToCheck(rows, 90, NOW)).toEqual(['deploy', 'old']);
    const keys = new Map([
      ['deploy', [{ id: 'AKIAEXAMPLE0001', created: daysAgo(200), active: true }, { id: 'AKIAEXAMPLE0002', created: daysAgo(500), active: false }]],
      ['old', [{ id: 'AKIAEXAMPLE0003', created: daysAgo(300), active: true }]],
    ]);
    const issues = credentialIssues(at, rows, keys, [{ user: 'boss', policy: null }, { user: 'deploy', policy: 'arn:aws:iam::aws:policy/AdministratorAccess' }], 90, NOW);
    expect(short(issues)).toEqual(['identity.root_mfa CRIT root', 'keys.root CRIT root', 'identity.no_mfa WARN wizard', 'identity.no_mfa CRIT boss', 'identity.wide WARN deploy', 'keys.old WARN …0001', 'keys.leftover INFO …0002', 'keys.unused WARN …0003']);
    expect(issues[4].repairs).toEqual([{ id: 'aws.policy.detach', args: { user: 'deploy', policy: 'arn:aws:iam::aws:policy/AdministratorAccess' } }]);
    expect(issues[5].repairs).toEqual([{ id: 'aws.key.disable', args: { user: 'deploy', key: 'AKIAEXAMPLE0001' } }]);
    expect(issues[7].params).toMatchObject({ owner: 'old', idle: 200 });
    expect(issues.every((issue) => issue.key.includes('|aws|123456789012||'))).toBe(true);
  });

  it('offers nothing for a key it could not name, and skips one that was disabled since the report', () => {
    const rows = credentialRows([HEAD, line('deploy', { key: daysAgo(200), used: daysAgo(1) })].join('\n'));
    expect(credentialIssues(at, rows, new Map(), [], 90, NOW)).toMatchObject([{ rule: 'keys.old', name: 'deploy', repairs: [] }]);
    expect(short(credentialIssues(at, rows, new Map([['deploy', [{ id: 'AKIAEXAMPLE0001', created: daysAgo(200), active: false }]]]), [], 90, NOW))).toEqual(['keys.leftover INFO …0001']);
  });

  it('finds roles anyone may take on', () => {
    const role = (name: string, statement: object) => `<member><RoleName>${name}</RoleName><AssumeRolePolicyDocument>${encodeURIComponent(JSON.stringify({ Statement: [{ Effect: 'Allow', ...statement }] }))}</AssumeRolePolicyDocument></member>`;
    const issues = roleIssues(at, items(role('open', { Principal: { AWS: '*' } }) + role('limited', { Principal: { AWS: '*' }, Condition: { StringEquals: {} } }) + role('own', { Principal: { Service: 'ec2.amazonaws.com' } })));
    expect(issues).toMatchObject([{ rule: 'identity.public', severity: 'CRIT', name: 'open', params: { role: 'open' } }]);
  });

  const groups = items('<item><groupId>sg-1</groupId><groupName>db</groupName><vpcId>vpc-1</vpcId></item><item><groupId>sg-2</groupId><groupName>web</groupName><vpcId>vpc-1</vpcId></item>');
  const ruleXml = (id: string, group: string, protocol: string, from: number, to: number, range = '0.0.0.0/0', egress = 'false') => `<item><securityGroupRuleId>${id}</securityGroupRuleId><groupId>${group}</groupId><isEgress>${egress}</isEgress><ipProtocol>${protocol}</ipProtocol><fromPort>${from}</fromPort><toPort>${to}</toPort>${range.includes(':') ? `<cidrIpv6>${range}</cidrIpv6>` : `<cidrIpv4>${range}</cidrIpv4>`}</item>`;
  const rules = items(ruleXml('sgr-1', 'sg-1', 'tcp', 5432, 5432) + ruleXml('sgr-2', 'sg-1', 'tcp', 5432, 5432, '::/0') + ruleXml('sgr-3', 'sg-2', 'tcp', 443, 443) + ruleXml('sgr-4', 'sg-1', '-1', -1, -1, '0.0.0.0/0', 'true') + ruleXml('sgr-5', 'sg-1', 'tcp', 22, 22, '198.51.100.0/24'));
  const face = '<item><networkInterfaceId>eni-1</networkInterfaceId><availabilityZone>eu-central-1a</availabilityZone><vpcId>vpc-1</vpcId><groupSet><item><groupId>sg-1</groupId></item></groupSet><association><publicIp>198.51.100.9</publicIp></association><attachment><instanceId>i-1</instanceId></attachment></item>';

  it('reads security groups by the rules that let everyone in', () => {
    const [issue, ...others] = groupIssues(at, groups, rules, items(face));
    expect(others).toEqual([]);
    expect(issue).toMatchObject({ rule: 'network.admin_open', severity: 'WARN', name: 'db (sg-1)', params: { ports: '5432', reached: 1 } });
    expect(issue.repairs[1]).toEqual({ id: 'aws.group.close', args: { group: 'sg-1', rules: 'sgr-1,sgr-2' } });
    expect(groupIssues(at, groups, items(ruleXml('sgr-9', 'sg-2', '-1', -1, -1)), null)[0]).toMatchObject({ rule: 'network.all_open', severity: 'CRIT' });
  });

  it('turns the same facts into exposed machines, matched with the ports of the resources on them', () => {
    const { firewalls, instances } = awsNetwork('eu-central-1', { groups, rules, faces: items(face), machines: items('<item><instanceId>i-1</instanceId><tagSet><item><key>Name</key><value>db-1</value></item></tagSet></item>') });
    const declared = new Map([[awsMachineKey('eu-central-1', 'i-1'), [{ port: 5432, resourceId: 'r1', resourceName: 'Shop DB', risk: 'high' as const }]]]);
    const [found] = exposuresOf('123456789012 · eu-central-1', firewalls, instances, declared, 'aws');
    expect(found).toMatchObject({ cloud: 'aws', instance: 'db-1 (i-1)', machine: 'i-1', externalIps: ['198.51.100.9'], reference: 'sg-1,sgr-1,sgr-2', resourceIds: ['r1'], sources: ['0.0.0.0/0', '::/0'] });
    expect(exposureLinks(found)).toEqual({ rule: expect.stringContaining('#SecurityGroup:groupId=sg-1'), machine: expect.stringContaining('#InstanceDetails:instanceId=i-1') });
  });

  it('reads buckets, databases, machines and clusters', () => {
    const bucket = { name: 'acme-files', region: 'eu-central-1', blocked: false, policy: false, acl: null };
    expect(short(s3Issues(at, [bucket, { ...bucket, name: 'open', policy: true }, { ...bucket, name: 'drop', acl: 'write' }, { ...bucket, name: 'safe', policy: true, blocked: true }]))).toEqual(['data.bucket_public WARN open', 'data.bucket_public CRIT drop']);

    const database = (name: string, more: string) => `<DBInstance><DBInstanceIdentifier>${name}</DBInstanceIdentifier><Engine>postgres</Engine><Endpoint><Address>${name}.rds</Address><Port>5432</Port></Endpoint><VpcSecurityGroups><VpcSecurityGroupMembership><VpcSecurityGroupId>sg-1</VpcSecurityGroupId></VpcSecurityGroupMembership></VpcSecurityGroups>${more}</DBInstance>`;
    const weak = '<PubliclyAccessible>true</PubliclyAccessible><StorageEncrypted>false</StorageEncrypted><BackupRetentionPeriod>0</BackupRetentionPeriod><DeletionProtection>false</DeletionProtection>';
    const issues = databaseIssues(at, items(database('shop', weak)), [], rules);
    expect(short(issues)).toEqual(['data.database_open CRIT shop', 'data.database_unencrypted WARN shop', 'data.database_backups WARN shop', 'data.database_protection INFO shop']);
    expect(repairs(issues[1])).toEqual([]);
    expect(databaseIssues(at, items(database('shop', weak)), [], null)[0]).toMatchObject({ rule: 'data.database_public', severity: 'INFO', params: { behind: 'msg:cloudsec.database.public' } });
    const cluster = items('<DBCluster><DBClusterIdentifier>orders</DBClusterIdentifier><StorageEncrypted>true</StorageEncrypted><BackupRetentionPeriod>1</BackupRetentionPeriod><DeletionProtection>false</DeletionProtection></DBCluster>');
    expect(databaseIssues(at, items(database('orders-1', `${weak}<DBClusterIdentifier>orders</DBClusterIdentifier>`).replace('true</PubliclyAccessible>', 'false</PubliclyAccessible>')), cluster, rules)).toMatchObject([{ rule: 'data.database_protection', repairs: [{ args: { cluster: 'orders' } }] }]);

    const machine = (id: string, tokens: string, more = '') => `<item><instanceId>${id}</instanceId><metadataOptions><httpTokens>${tokens}</httpTokens><httpEndpoint>enabled</httpEndpoint></metadataOptions><instanceState><name>running</name></instanceState>${more}</item>`;
    expect(short(instanceIssues(at, items(machine('i-1', 'optional', '<ipAddress>198.51.100.9</ipAddress>') + machine('i-2', 'optional') + machine('i-3', 'required'))))).toEqual(['compute.metadata_v1 WARN i-1', 'compute.metadata_v1 INFO i-2']);
    expect(short(eksIssues(at, [{ name: 'shop', resourcesVpcConfig: { endpointPublicAccess: true, publicAccessCidrs: ['0.0.0.0/0'] } }, { name: 'own', resourcesVpcConfig: { endpointPublicAccess: true, publicAccessCidrs: ['198.51.100.0/24'] } }, { name: 'inner', resourcesVpcConfig: { endpointPublicAccess: false } }]))).toEqual(['compute.cluster_open WARN shop']);
  });

  it('asks for a trail that records and offers to start one that stands still', () => {
    const trail = { TrailARN: 'arn:aws:cloudtrail:eu-central-1:123456789012:trail/all', HomeRegion: 'eu-central-1' };
    expect(trailIssues(at, [{ trail, logging: true }])).toEqual([]);
    expect(repairs(trailIssues(at, [{ trail, logging: false }])[0])).toEqual(['aws.trail.start']);
    expect(repairs(trailIssues(at, [])[0])).toEqual([]);
    expect(detectorIssues(at, ['d1'])).toEqual([]);
    expect(short(detectorIssues(at, []))).toEqual(['logging.detector_off INFO GuardDuty']);
  });

  it('repeats what GuardDuty and Security Hub report, each thing once', () => {
    expect(guardDutyIssues(at, 'd1', [{ id: 'g1', title: 'Coin mining', severity: 8, resource: { instanceDetails: { instanceId: 'i-1' } } }])[0]).toMatchObject({ severity: 'CRIT', name: 'i-1', params: { title: 'Coin mining' }, repairs: [{ args: { detector: 'd1', finding: 'g1' } }] });
    const finding = { Id: 'arn:f1', ProductArn: 'arn:p1', ProductName: 'Security Hub', Title: 'S3.1', Severity: { Label: 'HIGH' }, Resources: [{ Id: 'arn:aws:s3:::acme-files' }], Remediation: { Recommendation: { Text: 'Turn it on.', Url: 'javascript:alert(1)' } } };
    const [issue, ...others] = hubIssues(at, [finding, { ...finding, Id: 'arn:f2', ProductName: 'GuardDuty' }]);
    expect(others).toEqual([]);
    expect(issue).toMatchObject({ severity: 'WARN', url: expect.stringMatching(/^https:\/\/eu-central-1\.console\.aws\.amazon\.com\/securityhub/) });
  });

  it('offers only guardrails that are known to be off', () => {
    const guards = awsGuards({ 's3.publicAccess': true, 'ebs.encryption': false, 'ebs.snapshots': null, 'ec2.metadata': false, 'ec2.images': true });
    expect(guards.filter((guard) => guard.repair).map((guard) => guard.id)).toEqual(['ebs.encryption', 'ec2.metadata']);
  });
});

describe('Azure', () => {
  const subscription = '33333333-3333-4333-8333-333333333333';
  const scope = azureScope(subscription, 'public');
  const root = `/subscriptions/${subscription}`;
  const OWNER = `${root}/providers/Microsoft.Authorization/roleDefinitions/8e3af657-a8ff-443c-a75c-2fe8c4bcb635`;
  const ACCESS = OWNER.replace('8e3af657-a8ff-443c-a75c-2fe8c4bcb635', '18D7D88D-D35E-4FB5-A5C3-7773C20A72D9');

  it('tells applications with full rights on the subscription, and leaves narrower scopes alone', () => {
    const role = (id: string, principalType: string, roleDefinitionId: string, at = root) => ({ id: `${at}/providers/Microsoft.Authorization/roleAssignments/${id}`, properties: { scope: at, roleDefinitionId, principalType, principalId: `p-${id}` } });
    const issues = assignmentIssues(scope, [role('1', 'ServicePrincipal', OWNER), role('2', 'ServicePrincipal', ACCESS), role('3', 'ForeignGroup', OWNER), role('4', 'User', OWNER), role('5', 'ServicePrincipal', OWNER, `${root}/resourceGroups/shop`), role('6', 'ServicePrincipal', OWNER, '/providers/Microsoft.Management/managementGroups/all')]);
    expect(short(issues)).toEqual(['identity.wide WARN p-1', 'identity.impersonate WARN p-2', 'identity.outside WARN p-3', 'identity.wide WARN p-6']);
    expect(issues.map((issue) => issue.repairs.length)).toEqual([1, 1, 1, 0]);
  });

  const rule = (name: string, access: string, priority: number, ports: string, over: object = {}): NsgRule => ({ id: `${root}/resourceGroups/shop/providers/Microsoft.Network/networkSecurityGroups/web/securityRules/${name}`, name, properties: { direction: 'Inbound', access, priority, protocol: 'Tcp', sourceAddressPrefix: '*', destinationPortRange: ports, ...over } });
  const group = (name: string, securityRules: NsgRule[], subnets: string[] = []): NetworkGroup => ({ id: `${root}/resourceGroups/shop/providers/Microsoft.Network/networkSecurityGroups/${name}`, name, properties: { securityRules, subnets: subnets.map((id) => ({ id })) } });

  it('reads network groups the way Azure does: the stronger rule wins', () => {
    expect(nsgPorts(rule('r', 'Allow', 100, '', { destinationPortRanges: ['22', '5000-5010', '*'] }))).toEqual([{ from: 22, to: 22 }, { from: 5000, to: 5010 }, { from: 0, to: 65535 }]);
    expect(openRules(group('web', [rule('deny', 'Deny', 100, '22'), rule('allow', 'Allow', 200, '22')]))).toEqual([]);
    expect(openRules(group('web', [rule('deny', 'Deny', 300, '22'), rule('allow', 'Allow', 200, '22')]))).toHaveLength(1);
    expect(openRules(group('web', [rule('own', 'Allow', 200, '22', { sourceAddressPrefix: '198.51.100.0/24' }), rule('udp', 'Allow', 210, '22', { protocol: 'Udp' })]))).toEqual([]);
    expect(short(nsgIssues(scope, [group('web', [rule('ssh', 'Allow', 200, '22'), rule('site', 'Allow', 210, '443')])], null))).toEqual(['network.admin_open WARN web/ssh']);
    expect(nsgIssues(scope, [group('web', [rule('all', 'Allow', 200, '*')])], null)[0]).toMatchObject({ rule: 'network.all_open', severity: 'CRIT' });
  });

  const subnet = `${root}/resourceGroups/shop/providers/Microsoft.Network/virtualNetworks/n/subnets/a`;
  const address = `${root}/resourceGroups/shop/providers/Microsoft.Network/publicIPAddresses/ip`;
  const machine = `${root}/resourceGroups/shop/providers/Microsoft.Compute/virtualMachines/web-1`;
  const face = { id: `${root}/resourceGroups/shop/providers/Microsoft.Network/networkInterfaces/nic`, name: 'nic', location: 'westeurope', properties: { networkSecurityGroup: { id: `${root}/resourceGroups/shop/providers/Microsoft.Network/networkSecurityGroups/WEB` }, ipConfigurations: [{ properties: { publicIPAddress: { id: address }, subnet: { id: subnet } } }], virtualMachine: { id: machine } } };

  it('counts a machine as reached only when the group of its subnet lets the port through too', () => {
    const web = group('web', [rule('ssh', 'Allow', 200, '22')]);
    expect(nsgIssues(scope, [web], [face])[0].params).toMatchObject({ reached: 1 });
    expect(nsgIssues(scope, [web, group('subnet', [], [subnet])], [face])[0]).toMatchObject({ severity: 'INFO', params: { behind: 'msg:cloudsec.behind.none' } });
    const through = azureNetwork([web, group('subnet', [rule('some', 'Allow', 100, '20-30')], [subnet])], [face], [{ id: address, properties: { ipAddress: '198.51.100.20' } }]);
    const [found] = exposuresOf(subscription, through.firewalls, through.instances, new Map(), 'azure');
    expect(found).toMatchObject({ instance: 'web-1', machine, externalIps: ['198.51.100.20'], rule: 'web/ssh', ports: [{ from: 22, to: 22 }] });
    expect(exposureLinks(found, 'usgov')).toEqual({ rule: expect.stringMatching(/^https:\/\/portal\.azure\.us\/#@\/resource\/.*\/networkSecurityGroups\/web\/overview$/), machine: `https://portal.azure.us/#@/resource${machine}/overview` });
    expect(azureNetwork([web, group('subnet', [], [subnet])], [face], []).firewalls).toEqual([]);
  });

  it('reads storage, vaults, databases, clusters and web apps', () => {
    const account = { id: `${root}/a`, name: 'acmefiles', location: 'westeurope', properties: { allowBlobPublicAccess: true, supportsHttpsTrafficOnly: false } };
    expect(short(storageIssues(scope, [account], new Map([[account.id, ['images']]])))).toEqual(['data.bucket_public WARN acmefiles', 'data.storage_plain WARN acmefiles']);
    expect(short(storageIssues(scope, [{ ...account, properties: { allowBlobPublicAccess: true, supportsHttpsTrafficOnly: true } }], new Map()))).toEqual([]);
    expect(short(vaultIssues(scope, [{ id: 'v1', name: 'keys', properties: { enableSoftDelete: true } }, { id: 'v2', name: 'safe', properties: { enablePurgeProtection: true } }]))).toEqual(['data.vault_unprotected INFO keys']);

    const server = { id: `${root}/db`, name: 'shop', location: 'westeurope', properties: { version: '16', network: { publicNetworkAccess: 'Enabled' } } };
    const range = (name: string, startIpAddress: string, endIpAddress: string) => ({ name, properties: { startIpAddress, endIpAddress } });
    const open = serverIssues(scope, [{ server, rules: [range('all', '0.0.0.0', '255.255.255.255')], tls: false }]);
    expect(short(open)).toEqual(['data.database_open CRIT shop', 'data.database_plain WARN shop']);
    expect(open[0].repairs).toEqual([{ id: 'azure.db.close', args: { rule: `${root}/db/firewallRules/all` } }]);
    expect(serverIssues(scope, [{ server, rules: [range('azure', '0.0.0.0', '0.0.0.0')], tls: true }])).toMatchObject([{ rule: 'data.database_public', params: { behind: 'msg:cloudsec.database.azure' } }]);
    expect(serverIssues(scope, [{ server, rules: null, tls: null }])).toEqual([]);

    expect(short(aksIssues(scope, [{ id: 'k1', name: 'shop', properties: { enableRBAC: false } }, { id: 'k2', name: 'own', properties: { enableRBAC: true, apiServerAccessProfile: { authorizedIPRanges: ['198.51.100.0/24'] } } }]))).toEqual(['compute.cluster_open WARN shop', 'compute.cluster_legacy CRIT shop']);
    expect(short(webAppIssues(scope, [{ id: 'w1', name: 'site', properties: { httpsOnly: false } }, { id: 'w2', name: 'off', properties: { httpsOnly: false, state: 'Stopped' } }, { id: 'w3', name: 'good', properties: { httpsOnly: true } }]))).toEqual(['compute.app_plain WARN site']);
  });

  it('reads the records and the reports of Defender, one recommendation told once', () => {
    expect(loggingIssues(scope, [{ properties: { logs: [{ enabled: true }] } }])).toEqual([]);
    expect(short(loggingIssues(scope, [{ properties: { logs: [{ enabled: false }] } }]))).toEqual(['logging.off INFO Activity log']);
    expect(defenderIssues(scope, [{ properties: { pricingTier: 'Standard' } }])).toEqual([]);
    expect(short(defenderIssues(scope, [{ properties: { pricingTier: 'Free' } }]))).toEqual(['logging.detector_off INFO Defender for Cloud']);
    expect(short(alertIssues(scope, [{ id: 'a1', properties: { severity: 'High', status: 'Active', compromisedEntity: 'web-1', alertDisplayName: 'Brute force' } }, { id: 'a2', properties: { status: 'Dismissed' } }]))).toEqual(['provider.finding CRIT web-1']);
    const found = (resource: string) => ({ name: 'k1', properties: { displayName: 'Use MFA', status: { code: 'Unhealthy' }, resourceDetails: { Id: `${root}/${resource}` } } });
    const [issue, ...others] = assessmentIssues(scope, [found('one'), found('two'), { name: 'k2', properties: { status: { code: 'Healthy' } } }], [{ name: 'k1', properties: { severity: 'High', remediationDescription: '1. Open it.<br>2. <b>Switch it on.</b>' } }]);
    expect(others).toEqual([]);
    expect(issue).toMatchObject({ severity: 'WARN', name: 'one +1', params: { title: 'Use MFA' } });
    expect(issue.facts.find((fact) => fact.label === 'description')?.value).toBe('1. Open it.\n2. Switch it on.');
  });
});

describe('the events that move a border', () => {
  it('sorts the entries of the three audit trails and leaves the rest out', () => {
    expect(securityEventKind('gcp', 'google.iam.admin.v1.CreateServiceAccountKey')).toBe('keys');
    expect(securityEventKind('gcp', 'SetIamPolicy')).toBe('access');
    expect(securityEventKind('gcp', 'v1.compute.firewalls.patch')).toBe('network');
    expect(securityEventKind('gcp', 'google.cloud.run.v2.Services.UpdateService')).toBeNull();
    expect(securityEventKind('aws', 'signin:ConsoleLogin')).toBe('signIn');
    expect(securityEventKind('aws', 'iam:AttachUserPolicy')).toBe('access');
    expect(securityEventKind('aws', 'ec2:AuthorizeSecurityGroupIngress')).toBe('network');
    expect(securityEventKind('aws', 'cloudtrail:StopLogging')).toBe('logging');
    expect(securityEventKind('aws', 'ec2:DescribeInstances')).toBeNull();
    expect(securityEventKind('azure', 'Microsoft.Authorization/roleAssignments/write')).toBe('access');
    expect(securityEventKind('azure', 'Microsoft.Storage/storageAccounts/listKeys/action')).toBe('keys');
    expect(securityEventKind('azure', 'Microsoft.Network/networkSecurityGroups/securityRules/write')).toBe('network');
    expect(securityEventKind('azure', 'Microsoft.Compute/virtualMachines/start/action')).toBeNull();
    const change = { id: '1', at: 1, who: 'wizard', what: 'iam:CreateAccessKey', target: 'ci', from: '', ok: true, detail: '' };
    expect(securityEvents('aws', [change, { ...change, what: 'ecs:UpdateService' }])).toEqual([{ ...change, kind: 'keys' }]);
  });
});

describe('the tables behind the screen', () => {
  it('gives every rule an area and every repair its words, its right and a command', () => {
    for (const rule of Object.keys(CLOUD_RULES)) expect(CLOUD_AREAS).toContain(areaOfCloudRule(rule as keyof typeof CLOUD_RULES));
    const args = new Proxy({}, { get: (_target, name) => (name === 'guard' ? 's3.publicAccess' : name === 'rules' ? 'sgr-1,sgr-2' : `the ${String(name)}'s`), has: () => true }) as Record<string, string>;
    const used = new Set<string>();
    for (const id of Object.keys(REPAIRS)) {
      if (!isRepairId(id)) throw new Error(id);
      const facts = repairFacts(id);
      used.add(facts.words);
      expect(facts.needs, id).toMatch(/[.:/]/);
      expect(repairCommand({ cloud: 'aws', account: '123456789012', region: 'eu-central-1' }, { id, args }), id).toMatch(/^(?:gcloud|aws|az) \w/);
    }
    expect([...used].sort()).toEqual([...REPAIR_WORDS].sort());
    expect(isRepairId('toString')).toBe(false);
  });

  it('quotes what a name may hold, so that a command stays one command', () => {
    expect(repairCommand({ cloud: 'gcp', account: 'acme', region: '' }, { id: 'gcp.firewall.disable', args: { rule: "a'; rm -rf / #" } })).toBe(`gcloud compute firewall-rules update 'a'\\''; rm -rf / #' --project=acme --disabled`);
    expect(repairCommand({ cloud: 'aws', account: '1', region: 'eu-central-1' }, { id: 'aws.group.close', args: { group: 'sg-1', rules: 'sgr-1,sgr-2' } }).split('\n')).toEqual(['aws ec2 revoke-security-group-ingress --group-id sg-1 --security-group-rule-ids sgr-1 --region eu-central-1', 'aws ec2 revoke-security-group-ingress --group-id sg-1 --security-group-rule-ids sgr-2 --region eu-central-1']);
  });

  it('keeps every name inside its quotes, whatever the command', () => {
    const hostile = ["x'; touch /tmp/marker #", '$(marker)', 'a\ntouch marker', 'marker;x', '`marker`'];
    const loose = Object.keys(REPAIRS).flatMap((id) =>
      hostile.flatMap((text) => {
        const args = new Proxy({}, { get: (_target, name) => (name === 'guard' && id === 'aws.guard.on' ? 'ebs.encryption' : text), has: () => true });
        const command = notedCommand('aws', { id, args, account: text, region: text });
        return /marker/.test(command.replace(/'(?:[^']|'\\'')*'/g, "''")) ? [`${id}: ${command}`] : [];
      }),
    );
    expect(loose).toEqual([]);
    expect(notedCommand('gcp', { id: 'toString', args: {} })).toBe('');
    expect(notedCommand('gcp', null)).toBe('');
  });

  it('puts the worst first', () => {
    const issue = (rule: CloudIssue['rule'], severity: CloudIssue['severity'], name: string): CloudIssue => ({ key: name, rule, severity, name, place: '', params: {}, facts: [], url: null, at: null, repairs: [] });
    expect(bySeverity([issue('keys.old', 'WARN', 'b'), issue('keys.old', 'INFO', 'a'), issue('keys.old', 'CRIT', 'c'), issue('data.bucket_public', 'WARN', 'z')]).map((item) => item.name)).toEqual(['c', 'z', 'b', 'a']);
  });
});
