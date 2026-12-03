'use client';

import { useRouter } from 'next/navigation';
import { useTranslator } from '@/shared/i18n/provider';
import { ConfirmButton } from '@/shared/ui/interactive';
import { deleteResourceAction } from '../actions';

export function DeleteResource({ id, name, slug }: { id: string; name: string; slug: string }) {
  const t = useTranslator();
  const router = useRouter();
  return (
    <ConfirmButton
      label={t('common.delete')}
      icon="trash"
      variant="danger"
      title={t('resources.delete.title', { name })}
      body={t('resources.delete.body')}
      confirmLabel={t('common.delete')}
      onConfirm={async () => {
        await deleteResourceAction(id);
        router.push(`/p/${slug}/resources`);
      }}
    />
  );
}
