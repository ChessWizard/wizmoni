'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, useTransition } from 'react';
import type { ProjectRole } from '@/core/auth/access';
import { PROJECT_ROLES, isProjectRole } from '@/core/auth/access';
import type { Role } from '@/core/auth/roles';
import { PASSWORD_MIN, ROLES, canAssign } from '@/core/auth/roles';
import { ClaimSwitch } from '@/features/access/components/claim-tree';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { BASE_PATH } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox, foldText } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import { addUserAction, createInvitationAction, revokeInvitationAction } from '../actions';
import { FormResultLine } from './form-result';
import type { AccessCatalog } from './roles-panel';

export interface InvitationRow {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  state: 'pending' | 'accepted' | 'revoked' | 'expired';
  createdAt: number;
  expiresAt: number;
  allProjects: boolean;
  projects: number;
}

type JoinRole = Exclude<ProjectRole, 'NONE'>;
type JoinDraft = Record<string, JoinRole>;

function RoleField({ id, role, options, onChange }: { id: string; role: Role; options: readonly Role[]; onChange: (role: Role) => void }) {
  const t = useTranslator();
  return (
    <div className="field full">
      <label htmlFor={id}>{t('users.role')}</label>
      <SelectBox id={id} className="select" value={role} onChange={(event) => onChange(event.target.value as Role)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {t(`role.${option}`)}
          </option>
        ))}
      </SelectBox>
      <span className="hint">{t(`claims.roleHint.${role}`)}</span>
    </div>
  );
}

function JoinProjects({
  projects,
  value,
  all,
  role,
  me,
  onChange,
  onAll,
}: {
  projects: AccessCatalog['projects'];
  value: JoinDraft;
  all: boolean;
  role: Role;
  me: { role: Role };
  onChange: (next: JoinDraft) => void;
  onAll: (all: boolean) => void;
}) {
  const t = useTranslator();
  const [query, setQuery] = useState('');
  const words = foldText(query.trim()).split(/\s+/).filter(Boolean);
  const roles = PROJECT_ROLES.filter((item): item is JoinRole => item !== 'NONE' && canAssign(me.role, item));
  const first: JoinRole | undefined = roles.find((item) => item === role) ?? roles[0];
  const toggle = (slug: string) => {
    const next = { ...value };
    if (next[slug]) delete next[slug];
    else if (first) next[slug] = first;
    onChange(next);
  };
  return (
    <div className="field full">
      <span className="eyebrow">{t('claims.user.projects')}</span>
      <div className="access-all">
        <div className="claim-feature-text">
          <span className="small">{t('people.projects.all')}</span>
          <HelpTip icon="help" label={t('claims.tree.help', { name: t('people.projects.all') })}>
            {t('people.projects.allHint')}
          </HelpTip>
        </div>
        <ClaimSwitch on={all} label={t('people.projects.all')} onChange={onAll} />
      </div>
      {projects.length > 8 ? (
        <label className="people-search">
          <Icon name="search" size={15} />
          <span className="sr-only">{t('people.projects.search')}</span>
          <input type="search" value={query} placeholder={t('people.projects.search')} onChange={(event) => setQuery(event.target.value)} />
        </label>
      ) : null}
      <div className="join-projects">
        {projects
          .filter((project) => words.every((word) => foldText(`${project.name} ${project.slug}`).includes(word)))
          .map((project) => (
            <div key={project.slug} className={cn('join-project', value[project.slug] && 'is-on')}>
              <label>
                <input type="checkbox" checked={Boolean(value[project.slug])} disabled={!first} onChange={() => toggle(project.slug)} />
                <span className="truncate" title={project.name}>
                  {project.name}
                </span>
                {project.restricted ? <span className="xs faint">{t('claims.user.restricted')}</span> : null}
              </label>
              {value[project.slug] ? (
                <SelectBox className="select select-sm" aria-label={t('people.projects.role', { project: project.name })} value={value[project.slug]} onChange={(event) => (isProjectRole(event.target.value) && event.target.value !== 'NONE' ? onChange({ ...value, [project.slug]: event.target.value }) : undefined)}>
                  {roles.map((item) => (
                    <option key={item} value={item}>
                      {t(`members.role.${item}`)}
                    </option>
                  ))}
                </SelectBox>
              ) : null}
            </div>
          ))}
      </div>
      <span className="hint">{all ? t('people.projects.allOnHint') : Object.keys(value).length ? t('people.projects.pickedHint', { count: Object.keys(value).length }) : t('people.projects.emptyHint')}</span>
    </div>
  );
}

export function AddPersonDialog({ me, projects, origin, open, onClose }: { me: { role: Role }; projects: AccessCatalog['projects']; origin: string | null; open: boolean; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const assignable = ROLES.filter((role) => canAssign(me.role, role));
  const [way, setWay] = useState<'invite' | 'password'>('invite');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>(assignable.includes('VIEWER') ? 'VIEWER' : assignable[0]);
  const [password, setPassword] = useState('');
  const [joined, setJoined] = useState<JoinDraft>({});
  const [all, setAll] = useState(false);
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const browserOrigin = useSyncExternalStore(
    () => () => undefined,
    () => `${window.location.origin}${BASE_PATH}`,
    () => '',
  );
  const clear = () => {
    setJoined({});
    setAll(false);
    setEmail('');
    setName('');
    setPassword('');
  };
  const submit = () =>
    start(async () => {
      setResult(null);
      const wanted = Object.entries(joined).map(([slug, projectRole]) => ({ slug, role: projectRole }));
      if (way === 'invite') {
        const done = await createInvitationAction({ email, name: name || undefined, role, allProjects: all, projects: wanted });
        if ('error' in done) return setResult({ error: done.error });
        setLink({ url: `${origin ?? browserOrigin}/invite/${done.token}`, expiresAt: done.expiresAt });
      } else {
        const done = await addUserAction({ email, name, role, password, allProjects: all, projects: wanted });
        setResult(done ?? null);
        if (!done || 'error' in done) return;
      }
      clear();
      router.refresh();
    });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('people.add.title')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.close')}
          </button>
          <button type="submit" form="people-add" className="btn btn-primary" disabled={pending}>
            <Icon name={way === 'invite' ? 'send' : 'plus'} size={14} />
            {way === 'invite' ? t('invite.create') : t('users.add')}
          </button>
        </>
      }
    >
      <form
        id="people-add"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Segmented
          value={way}
          onChange={(next) => {
            setWay(next);
            setResult(null);
            setLink(null);
          }}
          options={[
            { value: 'invite', label: t('people.add.invite') },
            { value: 'password', label: t('people.add.password') },
          ]}
        />
        <p className="small muted">{way === 'invite' ? t('invite.lede') : t('people.add.passwordHint')}</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="add-email">{t('users.email')}</label>
            <input id="add-email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="add-name">{way === 'invite' ? t('invite.nameOptional') : t('users.name')}</label>
            <input id="add-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required={way === 'password'} />
          </div>
          <RoleField id="add-role" role={role} options={assignable} onChange={setRole} />
          {role === 'OWNER' ? null : <JoinProjects projects={projects} value={joined} all={all} role={role} me={me} onChange={setJoined} onAll={setAll} />}
          {way === 'password' ? (
            <div className="field full">
              <label htmlFor="add-password">{t('users.password')}</label>
              <PasswordInput id="add-password" className="input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required />
              <span className="hint">{t('users.passwordHint', { min: PASSWORD_MIN })}</span>
            </div>
          ) : null}
        </div>
        <FormResultLine result={result} />
        {link ? (
          <div className="notice ok stack" style={{ gap: 8 }}>
            <b className="small">{t('invite.linkReady')}</b>
            <div className="command">
              <pre className="mono">{link.url}</pre>
              <CopyButton text={link.url} />
            </div>
            <span className="xs">{t('invite.linkHint', { at: format.dateTime(link.expiresAt) })}</span>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function InvitationList({ invitations, me }: { invitations: InvitationRow[]; me: { role: Role } }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const waiting = invitations.filter((item) => item.state === 'pending');
  const shown = all ? invitations : waiting;
  const tone = { pending: 'info', accepted: 'ok', revoked: 'muted', expired: 'warn' } as const;
  if (!invitations.length) return null;
  return (
    <div className="people-invites">
      <div className="row spread">
        <span className="eyebrow">{t('invite.panel')}</span>
        {invitations.length > waiting.length ? (
          <button type="button" className="link-btn" onClick={() => setAll((value) => !value)}>
            {all ? t('people.invites.waiting') : t('people.invites.all')}
          </button>
        ) : null}
      </div>
      {shown.length ? (
        <ul>
          {shown.map((item) => (
            <li key={item.id}>
              <div className="people-invite-text">
                <span className="truncate small">{item.name ? `${item.name} · ${item.email}` : item.email}</span>
                <span className="xs muted">
                  {t(`role.${item.role}`)} · {item.allProjects ? t('people.projects.allShort') : t('people.projects.joined', { count: item.projects })} · {item.state === 'pending' ? t('invite.expires', { at: format.dateTime(item.expiresAt) }) : <Chip tone={tone[item.state]}>{t(`invite.state.${item.state}`)}</Chip>}
                </span>
              </div>
              {item.state === 'pending' && canAssign(me.role, item.role) ? (
                <button
                  type="button"
                  className="icon-btn"
                  title={t('invite.revoke')}
                  aria-label={t('invite.revoke')}
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const done = await revokeInvitationAction(item.id);
                      setError(done && 'error' in done ? done.error : null);
                      router.refresh();
                    })
                  }
                >
                  <Icon name="x" size={14} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <span className="xs faint">{t('people.invites.none')}</span>
      )}
      {error ? <span className="error-text xs">{t(error as MessageKey)}</span> : null}
    </div>
  );
}
