import { redirect } from 'next/navigation';

export default async function LoadTestRedirect({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  redirect(`/p/${encodeURIComponent(slug)}/tests/loadtests/${encodeURIComponent(id)}`);
}
