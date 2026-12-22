'use client';

import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Empty, Panel } from '@/shared/ui/primitives';

export default function FailedPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useTranslator();
  return (
    <div className="page">
      <Panel>
        <Empty
          title={t('page.failed.title')}
          body={t('page.failed.body')}
          action={
            <button type="button" className="btn btn-primary" onClick={() => retry()}>
              <Icon name="refresh" size={16} />
              {t('common.retry')}
            </button>
          }
        />
        <pre className="code">{error.digest ? `${error.message}\n\n${error.digest}` : error.message}</pre>
      </Panel>
    </div>
  );
}
