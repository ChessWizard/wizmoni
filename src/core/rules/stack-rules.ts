import { CONFIRM_STATE } from '../insights/confirm';
import type { StackDerived } from '../stacks/derive';
import type { RuleDefinition } from './types';

function stack(derived: unknown): StackDerived | null {
  return derived && (derived as { kind?: string }).kind === 'stack' ? (derived as StackDerived) : null;
}

export const stackMemberDown: RuleDefinition<{ _: boolean }> = {
  key: 'stack.member.down',
  appliesTo: 'stack',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = stack(derived);
    if (!current) return [];
    return current.members
      .filter((member) => member.enabled && member.status === 'DOWN')
      .map((member) => ({
        subject: `member:${member.name}`,
        severity: member.required ? ('CRIT' as const) : ('WARN' as const),
        params: { member: member.name, role: `msg:stack.role.${member.role}`, effect: `msg:rule.stack.member.down.effect.${member.required ? 'required' : 'optional'}` },
        evidence: { member: member.id, kind: member.kind, error: member.error, collectedAt: member.collectedAt },
      }));
  },
};

export const stackMissingRole: RuleDefinition<{ _: boolean }> = {
  key: 'stack.role.missing',
  appliesTo: 'stack',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = stack(derived);
    if (!current || !current.missing.length) return [];
    return current.missing.map((role) => ({ subject: `role:${role}`, severity: 'INFO' as const, params: { role: `msg:stack.role.${role}`, template: `msg:stack.template.${current.template}` }, evidence: { missing: current.missing } }));
  },
};

export const stackEmpty: RuleDefinition<{ _: boolean }> = {
  key: 'stack.empty',
  appliesTo: 'stack',
  category: 'configuration',
  defaults: { _: true },
  fixes: 1,
  whenFailed: true,
  evaluate({ derived, error }) {
    const current = stack(derived);
    if (error ? error !== 'collect.error.stack' : !current || current.members.length > 0) return [];
    return [{ subject: 'members', severity: 'INFO', params: {}, evidence: {} }];
  },
};

export const STACK_RULES = [stackMemberDown, stackMissingRole, stackEmpty];
