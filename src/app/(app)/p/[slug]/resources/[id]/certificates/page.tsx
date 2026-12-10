import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { managedCertificates } from '@/services/certs/cert-manager';
import { certificatesCheckedAt, latestCertificates, refreshCertificates } from '@/services/certs/check';
import { reachableTargets } from '@/services/hosts/access';
import { getResource } from '@/services/resources/repo';
import { loadProject } from '@/features/projects/load';
import { CertificatesScreen } from '@/features/certificates/components/certificates-screen';

export default async function CertificatesPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [user, project, resource] = await Promise.all([requireUser(), loadProject(slug), getResource(id)]);
  if (!resource || resource.projectId !== project.id) notFound();
  const targets = await reachableTargets(resource);
  const groups = await Promise.all(
    targets.map(async (target) => {
      const checks = certificatesCheckedAt(target.id) ? await latestCertificates(target.id) : await refreshCertificates(target.id);
      return { member: resource.kind === 'cluster' ? target.name : null, checkedAt: certificatesCheckedAt(target.id), checks };
    }),
  );
  const kube = targets.find((target) => target.kube);
  const managed = kube ? await managedCertificates(kube) : null;
  return (
    <CertificatesScreen
      resource={{ id: resource.id, name: resource.name }}
      groups={groups}
      managed={managed}
      managedOwner={kube?.id ?? resource.id}
      hostType={targets[0]?.host.type ?? 'none'}
      canOperate={can(user.role, 'operate')}
    />
  );
}
