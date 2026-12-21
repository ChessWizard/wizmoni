import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { DEFAULT_EXPIRY_STEPS } from '@/core/certs/types';
import { managedCertificates } from '@/services/certs/cert-manager';
import { certificatesCheckedAt, latestCertificates, refreshCertificates } from '@/services/certs/check';
import { reachableTargets } from '@/services/hosts/access';
import { renewalViews } from '@/services/certs/store';
import { getResource } from '@/services/resources/repo';
import { certExpirySteps } from '@/services/security/scan';
import { loadProjectArea } from '@/features/projects/load';
import { CertificatesScreen } from '@/features/certificates/components/certificates-screen';

export default async function CertificatesPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources'), getResource(id)]);
  if (!resource || resource.projectId !== project.id) notFound();
  const targets = await reachableTargets(resource);
  const groups = await Promise.all(
    targets.map(async (target) => {
      const cached = await latestCertificates(target.id);
      const checks = cached.length || certificatesCheckedAt(target.id) ? cached : await refreshCertificates(target.id);
      return { member: resource.kind === 'cluster' ? target.name : null, checkedAt: certificatesCheckedAt(target.id), checks };
    }),
  );
  const kube = targets.find((target) => target.kube);
  const managed = kube ? await managedCertificates(kube) : null;
  const [renewals, steps] = await Promise.all([kube ? renewalViews(kube.id, managed?.certificates ?? []) : Promise.resolve({}), certExpirySteps(project.id)]);
  return (
    <CertificatesScreen
      resource={{ id: resource.id, name: resource.name }}
      slug={project.slug}
      groups={groups}
      managed={managed}
      managedOwner={kube?.id ?? resource.id}
      renewals={renewals}
      steps={steps ?? DEFAULT_EXPIRY_STEPS}
      hostType={targets[0]?.host.type ?? 'none'}
      canOperate={permits(project.access, 'resources', 'operate')}
    />
  );
}
