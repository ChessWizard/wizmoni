'use client';

import type { PipelineState } from '@/core/delivery/model';
import { PIPELINE_TONE } from '@/core/delivery/model';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import type { IconName } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';

const STATE_ICON: Record<PipelineState, IconName> = {
  queued: 'clock',
  running: 'refresh',
  waiting: 'lock',
  success: 'check',
  failure: 'x',
  cancelled: 'stop',
  skipped: 'chevron',
  neutral: 'info',
};

export function StateChip({ state }: { state: PipelineState }) {
  const t = useTranslator();
  return (
    <Chip tone={PIPELINE_TONE[state]}>
      <Icon name={STATE_ICON[state]} size={12} className={state === 'running' ? 'spin' : undefined} />
      {t(`delivery.state.${state}` as MessageKey)}
    </Chip>
  );
}

export function useErrorText() {
  const t = useTranslator();
  return (error: string) => (/^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(error) ? t(error as MessageKey) : error);
}

export function shortSha(sha: string | null | undefined): string {
  return sha ? sha.slice(0, 7) : '';
}

export function CommitRef({ branch, sha, url }: { branch: string | null; sha: string | null; url?: string | null }) {
  return (
    <span className="row xs mono" style={{ gap: 6 }}>
      {branch ? (
        <span className="delivery-branch" title={branch}>
          <Icon name="split" size={12} />
          {branch}
        </span>
      ) : null}
      {sha ? (
        url ? (
          <a href={url} target="_blank" rel="noreferrer" className="faint">
            {shortSha(sha)}
          </a>
        ) : (
          <span className="faint">{shortSha(sha)}</span>
        )
      ) : null}
    </span>
  );
}

export function commitUrl(repositoryUrl: string | null, sha: string | null): string | null {
  return repositoryUrl && sha ? `${repositoryUrl}/commit/${sha}` : null;
}
