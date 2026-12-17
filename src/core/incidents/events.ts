export interface EventDescription {
  key: string;
  params: Record<string, string | number>;
  refs: Record<string, string>;
  rule: { key: string; params: Record<string, string | number> } | null;
  text: string | null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function targetsText(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .map((item) => {
      const target = (item ?? {}) as { name?: unknown; onCall?: unknown; via?: unknown; error?: unknown };
      const via = Array.isArray(target.via) && target.via.length ? ` · ${target.via.join('+')}` : '';
      const onCall = target.onCall ? ` (${str(target.onCall)})` : '';
      return `${str(target.name)}${onCall}${via}${target.error ? ' ⚠' : ''}`;
    })
    .join(', ');
}

export function describeEvent(kind: string, detail: Record<string, unknown>): EventDescription {
  const rule = typeof detail.ruleKey === 'string' ? { key: detail.ruleKey, params: (detail.params ?? {}) as Record<string, string | number> } : null;
  const base: EventDescription = { key: `incident.event.${kind}`, params: {}, refs: {}, rule, text: null };
  switch (kind) {
    case 'created':
      return detail.origin === 'manual'
        ? { ...base, key: 'incident.event.created.manual', params: { title: str(detail.title) } }
        : { ...base, key: 'incident.event.created.auto', params: { subject: str(detail.subject) }, refs: { severity: `severity.${str(detail.severity)}` } };
    case 'finding.joined':
      return { ...base, params: { subject: str(detail.subject) }, refs: { severity: `severity.${str(detail.severity)}` } };
    case 'finding.resolved':
      return { ...base, params: { subject: str(detail.subject) } };
    case 'finding.archived':
      return { ...base, params: { subject: str(detail.subject) } };
    case 'archived':
      return { ...base, refs: { span: `archive.span.${str(detail.mode) || 'escalates'}` } };
    case 'unarchived':
      return { ...base, refs: { reason: `incident.unarchive.${str(detail.reason) || 'manual'}` } };
    case 'finding.removed':
      return { ...base, params: { subject: str(detail.subject) }, refs: { reason: `incident.removed.${str(detail.reason) || 'manual'}` } };
    case 'severity':
      if (detail.settled) return { ...base, key: 'incident.event.severity.settled', refs: { to: `severity.${str(detail.to)}`, from: `severity.${str(detail.from)}` } };
      if (detail.auto) return { ...base, key: 'incident.event.severity.auto', params: { subject: str(detail.subject) }, refs: { severity: `severity.${str(detail.severity)}` } };
      if (detail.locked === false) return { ...base, key: 'incident.event.severity.unlocked' };
      return { ...base, key: 'incident.event.severity.set', refs: { to: `severity.${str(detail.to)}`, from: `severity.${str(detail.from)}` } };
    case 'status':
      return {
        ...base,
        params: { settleMin: num(detail.settleMin), mergedInto: num(detail.mergedInto) },
        refs: { from: `incident.status.${str(detail.from)}`, to: `incident.status.${str(detail.to)}`, reason: `incident.reason.${str(detail.reason) || str(detail.via) || 'manual'}` },
      };
    case 'owner':
      return detail.ownerId ? { ...base, key: 'incident.event.owner.set', params: { name: str(detail.name) } } : { ...base, key: 'incident.event.owner.cleared' };
    case 'title':
      return { ...base, params: { title: str(detail.title) }, text: str(detail.summary) || null };
    case 'note':
      return detail.auto ? { ...base, key: 'incident.event.note.auto' } : { ...base, text: str(detail.text) };
    case 'escalation.paged':
      return detail.manual
        ? { ...base, key: 'incident.event.escalation.manual', params: { targets: targetsText(detail.targets) } }
        : { ...base, params: { policy: str(detail.policy), step: num(detail.step), round: num(detail.round), targets: targetsText(detail.targets) } };
    case 'escalation.exhausted':
      return { ...base, params: { policy: str(detail.policy), steps: num(detail.steps), rounds: num(detail.rounds) } };
    case 'escalation.policy':
      if (detail.name) return { ...base, key: 'incident.event.escalation.policy.set', params: { name: str(detail.name) } };
      return { ...base, key: detail.choice === 'default' ? 'incident.event.escalation.policy.default' : 'incident.event.escalation.policy.cleared' };
    case 'runbook.step':
      return { ...base, key: detail.done ? 'incident.event.runbook.done' : 'incident.event.runbook.undone', params: { runbook: str(detail.runbook), step: str(detail.step) || str(detail.stepId) } };
    case 'flow.run':
      return { ...base, params: { flow: str(detail.flow) }, refs: { outcome: `flow.outcome.${str(detail.outcome) || 'SKIPPED'}` } };
    case 'postmortem':
      return { ...base, key: `incident.event.postmortem.${str(detail.state) || 'edited'}`, params: { model: str(detail.model), error: str(detail.error) } };
    case 'update':
      return { ...base, text: str(detail.text), refs: detail.status ? { status: `incident.updateStatus.${str(detail.status)}` } : {}, key: detail.status ? 'incident.event.update.status' : 'incident.event.update' };
    case 'merged':
      return detail.into ? { ...base, key: 'incident.event.merged.into', params: { into: num(detail.into) } } : { ...base, key: 'incident.event.merged.from', params: { from: num(detail.from) } };
    case 'silenced':
      return detail.silenceId
        ? { ...base, key: 'incident.event.silenced.manual', params: { minutes: num(detail.minutes) }, text: str(detail.reason) || null }
        : { ...base, key: 'incident.event.silenced.hold', params: { hold: str(detail.by).split(':')[0] || '' }, refs: { hold: `incident.hold.${str(detail.by).split(':')[0] || 'silence'}` } };
    case 'visibility':
      return { ...base, key: detail.public ? 'incident.event.visibility.on' : 'incident.event.visibility.off', params: { title: str(detail.publicTitle) } };
    case 'deploy':
      return { ...base, params: { name: str(detail.name), resource: str(detail.resource) } };
    default:
      return base;
  }
}
