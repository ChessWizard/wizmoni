'use client';

import Link from 'next/link';
import type { FlowAction, FlowTrigger } from '@/core/flows/types';
import type { FlowTemplateKey } from '@/core/flows/templates';
import { FLOW_TEMPLATES } from '@/core/flows/templates';
import { useAllowed } from '@/features/access/components/access-provider';
import { describeAction, describeTrigger } from '@/features/flows/describe';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, Chip, Empty, Panel } from '@/shared/ui/primitives';

export interface ProtectionFlow {
  id: string;
  name: string;
  enabled: boolean;
  dryRun: boolean;
  trigger: FlowTrigger | null;
  action: FlowAction | null;
  lastActedAt: number | null;
}

const TEMPLATE_ICON: Record<FlowTemplateKey, IconName> = { block: 'shield', breach: 'bell', rescan: 'target', tell: 'link' };

export function AutomationPart({ slug, flows, names }: { slug: string; flows: ProtectionFlow[]; names: Record<string, string> }) {
  const t = useTranslator();
  const format = useFormat();
  const allowed = useAllowed();
  const manages = allowed('flows.manage');
  return (
    <div className="stack-lg">
      <Panel title={t('security.flows.title')} icon="flows" actions={manages ? <ButtonLink href={`/p/${slug}/flows/new?template=block`} icon="plus" small>{t('flow.create')}</ButtonLink> : null}>
        {flows.length ? (
          <ul className="sec-flows">
            {flows.map((flow) => (
              <li key={flow.id}>
                <div className="sec-flow-head">
                  <Link href={manages ? `/p/${slug}/flows/${flow.id}` : `/p/${slug}/flows?flow=${flow.id}`}>
                    <b>{flow.name}</b>
                  </Link>
                  <span className="row wrap" style={{ gap: 6 }}>
                    <Chip tone={flow.enabled ? 'ok' : 'muted'}>{flow.enabled ? t('flow.on') : t('flow.off')}</Chip>
                    {flow.dryRun ? <Chip tone="info">{t('flow.dryRun')}</Chip> : <Chip tone="warn">{t('flow.live')}</Chip>}
                  </span>
                </div>
                <div className="small">
                  <Icon name="clock" size={13} /> {describeTrigger(t, format.duration, flow.trigger, names)}
                </div>
                <div className="small">
                  <Icon name="zap" size={13} /> {describeAction(t, flow.action, names)}
                </div>
                <div className="faint xs">{flow.lastActedAt ? t('flow.lastActed', { ago: format.ago(flow.lastActedAt) }) : t('flow.neverActed')}</div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title={t('security.flows.empty.title')} body={t('security.flows.empty.body')} />
        )}
      </Panel>
      {manages ? (
        <Panel title={t('security.flows.examples')} icon="plus">
          <div className="sec-examples">
            {FLOW_TEMPLATES.map((key) => (
              <Link key={key} href={`/p/${slug}/flows/new?template=${key}`} className="sec-example">
                <Icon name={TEMPLATE_ICON[key]} size={18} />
                <b>{t(`flow.template.${key}.name`)}</b>
                <span className="small muted">{t(`flow.template.${key}.body`)}</span>
              </Link>
            ))}
          </div>
          <p className="hint">{t('security.flows.examplesHint')}</p>
        </Panel>
      ) : null}
    </div>
  );
}
