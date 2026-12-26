'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import type { Role } from '@/core/auth/roles';
import { PASSWORD_MIN, ROLES, canManagePerson } from '@/core/auth/roles';
import { exceptionCount, initialsOf } from '@/core/auth/drafts';
import type { PersonEvent } from '@/services/auth/people';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, DialogButtons, Modal } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import { Chip, Empty, Notice } from '@/shared/ui/primitives';
import { foldText } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import { resetPasswordAction, setUserDisabledAction } from '../actions';
import { personHistoryAction } from '../role-actions';
import { FormResultLine } from './form-result';
import { LevelChip } from './level-steps';
import type { InvitationRow } from './people-add';
import { AddPersonDialog, InvitationList } from './people-add';
import type { OwnAccess, PersonAccessRow } from './person-access';
import { PersonAccess, effectiveClaims, effectiveGrants } from './person-access';
import type { AccessCatalog } from './roles-panel';

export interface PersonRow extends PersonAccessRow {
  disabled: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

export interface PeopleData {
  users: PersonRow[];
  invitations: InvitationRow[];
  catalog: AccessCatalog;
  own: OwnAccess;
  selected: string | null;
}

type Filter = 'all' | 'custom' | 'disabled' | Role;

function Avatar({ person, large }: { person: Pick<PersonRow, 'name' | 'email' | 'role'>; large?: boolean }) {
  return (
    <span className={cn('person-avatar', large && 'is-large', `role-${person.role.toLowerCase()}`)} aria-hidden="true">
      {initialsOf(person.name, person.email)}
    </span>
  );
}

function PersonHistory({ personId }: { personId: string }) {
  const t = useTranslator();
  const format = useFormat();
  const [events, setEvents] = useState<PersonEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const load = () =>
    start(async () => {
      try {
        setEvents(await personHistoryAction(personId));
        setFailed(false);
      } catch {
        setFailed(true);
      }
    });
  return (
    <details
      className="person-block"
      onToggle={(event) => {
        if (event.currentTarget.open && !events && !pending) load();
      }}
    >
      <summary>
        <Icon name="clock" size={15} />
        {t('people.history.title')}
      </summary>
      {failed ? <Notice tone="crit">{t('people.history.failed')}</Notice> : null}
      {!events && !failed ? <span className="xs muted">{t('common.loading')}</span> : null}
      {events && !events.length ? <span className="xs muted">{t('people.history.none')}</span> : null}
      {events?.length ? (
        <ol className="person-history">
          {events.map((event) => (
            <li key={event.id}>
              <div className="row spread wrap">
                <strong className="small">{t(`people.history.kind.${event.kind}`)}</strong>
                <span className="xs muted">{t('people.history.by', { by: event.by ?? t('people.history.system'), at: format.dateTime(event.at) })}</span>
              </div>
              {event.change ? (
                <div className="save-bar-items">
                  {event.change.role ? <span>{t('people.bar.role', { from: t(`role.${event.change.role.from}`), to: t(`role.${event.change.role.to}`) })}</span> : null}
                  {event.change.claims.map((change) => (
                    <span key={change.area}>
                      {t(`claims.area.${change.area}`)} <LevelChip level={change.from} /> → <LevelChip level={change.to} />
                    </span>
                  ))}
                  {event.change.features.map((change) => (
                    <span key={change.feature}>{t(change.open ? 'people.bar.opened' : 'people.bar.closed', { feature: t(`claims.feature.${change.feature}`) })}</span>
                  ))}
                  {event.change.allProjects === null ? null : <span>{t(event.change.allProjects ? 'people.bar.allOn' : 'people.bar.allOff')}</span>}
                  {event.change.granted.length ? <span>{t('people.history.granted', { grants: event.change.granted.map((grant) => t(`assistantAccess.grant.${grant}`)).join(', ') })}</span> : null}
                  {event.change.revoked.length ? <span>{t('people.history.revoked', { grants: event.change.revoked.map((grant) => t(`assistantAccess.grant.${grant}`)).join(', ') })}</span> : null}
                  {event.change.projects.map((project) => (
                    <span key={project.slug}>
                      {project.slug}: {t(project.from ? `members.role.${project.from}` : 'members.role.default')} → {t(project.to ? `members.role.${project.to}` : 'members.role.default')}
                      {project.exceptions ? <span className="muted">{t('people.exceptions', { count: project.exceptions.to })}</span> : null}
                    </span>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </details>
  );
}

function AccountActions({ person, onResult }: { person: PersonRow; onResult: (result: FormResult | null) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="row wrap">
      <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
        <Icon name="key" size={14} />
        {t('users.resetPassword')}
      </button>
      <ConfirmButton
        small
        variant={person.disabled ? 'default' : 'danger'}
        icon={person.disabled ? 'check' : 'lock'}
        label={person.disabled ? t('users.enable') : t('users.disable')}
        title={person.disabled ? t('people.enable.title', { name: person.name }) : t('people.disable.title', { name: person.name })}
        body={person.disabled ? t('people.enable.body') : t('people.disable.body')}
        confirmLabel={person.disabled ? t('users.enable') : t('users.disable')}
        onConfirm={async () => {
          onResult((await setUserDisabledAction(person.id, !person.disabled)) ?? null);
          router.refresh();
        }}
      />
      <Modal open={open} onClose={() => setOpen(false)} title={t('people.password.title', { name: person.name })} footer={<DialogButtons form="reset-password" onCancel={() => setOpen(false)} pending={pending} label={t('common.save')} />}>
        <form
          id="reset-password"
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            start(async () => {
              const done = await resetPasswordAction(person.id, password);
              if (done && 'ok' in done) {
                setPassword('');
                setOpen(false);
                onResult(done);
              } else setResult(done ?? null);
            });
          }}
        >
          <p className="small muted">{t('people.password.body')}</p>
          <PasswordInput className="input" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t('users.newPassword', { min: PASSWORD_MIN })} autoComplete="new-password" />
          <FormResultLine result={result} />
        </form>
      </Modal>
    </div>
  );
}

export function PeopleScreen({ data, me, origin }: { data: PeopleData; me: { id: string; role: Role }; origin: string | null }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const { users, invitations, catalog, own } = data;
  const [selected, setSelected] = useState<string | null>(users.some((user) => user.id === data.selected) ? data.selected : null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [next, setNext] = useState<{ id: string | null } | null>(null);
  const [notice, setNotice] = useState<{ id: string; result: FormResult | null } | null>(null);

  const rows = useMemo(
    () =>
      users.map((user) => ({
        ...user,
        exceptions: exceptionCount(effectiveClaims(catalog, user), catalog.roles[user.role], effectiveGrants(catalog, user), catalog.assistant[user.role]) + user.projects.reduce((sum, project) => sum + Object.keys(project.claims).length, 0),
        open: user.role === 'OWNER' ? null : catalog.projects.filter((project) => { const role = user.projects.find((item) => item.slug === project.slug)?.role; return role ? role !== 'NONE' : user.allProjects && !project.restricted; }).length,
        text: foldText(`${user.name} ${user.email} ${t(`role.${user.role}`)}`),
      })),
    [users, catalog, t],
  );
  const words = foldText(query.trim()).split(/\s+/).filter(Boolean);
  const shown = rows
    .filter((row) => (filter === 'all' ? true : filter === 'custom' ? row.exceptions > 0 : filter === 'disabled' ? row.disabled : row.role === filter))
    .filter((row) => words.every((word) => row.text.includes(word)))
    .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.name.localeCompare(b.name));
  const filters: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: t('people.filter.all'), count: rows.length },
    ...ROLES.map((role) => ({ id: role as Filter, label: t(`role.${role}`), count: rows.filter((row) => row.role === role).length })),
    { id: 'custom', label: t('people.filter.custom'), count: rows.filter((row) => row.exceptions > 0).length },
    { id: 'disabled', label: t('people.filter.disabled'), count: rows.filter((row) => row.disabled).length },
  ];
  const person = rows.find((row) => row.id === selected) ?? null;
  const editable = person ? canManagePerson(me, person) : false;

  const show = useCallback((id: string | null) => {
    setSelected(id);
    setDirty(false);
    setNext(null);
    window.history.replaceState(null, '', withBasePath(id ? `/settings?tab=people&user=${id}` : '/settings?tab=people'));
  }, []);

  const pick = (id: string | null) => {
    if (id === selected) return;
    if (dirty) setNext({ id });
    else show(id);
  };

  useEffect(() => {
    if (!dirty) return;
    const onLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  return (
    <div className={cn('people', person && 'has-person')}>
      <aside className="panel people-list">
        <div className="people-tools">
          <label className="people-search">
            <Icon name="search" size={15} />
            <span className="sr-only">{t('people.search')}</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('people.search')} type="search" />
          </label>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
            <Icon name="plus" size={14} />
            {t('people.add')}
          </button>
        </div>
        <div className="people-filters">
          {filters
            .filter((item) => item.count > 0 || item.id === filter)
            .map((item) => (
              <button key={item.id} type="button" className={cn('filter-chip', filter === item.id && 'is-on')} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label}
                <span className="filter-chip-count">{item.count}</span>
              </button>
            ))}
        </div>
        {shown.length ? (
          <ul className="people-rows">
            {shown.map((row) => (
              <li key={row.id}>
                <button type="button" className={cn('person-row', row.id === selected && 'is-on', row.disabled && 'is-off')} aria-current={row.id === selected ? 'true' : undefined} onClick={() => pick(row.id)}>
                  <Avatar person={row} />
                  <span className="person-row-text">
                    <span className="person-row-name">
                      <span className="truncate">{row.name}</span>
                      {row.id === me.id ? <span className="xs faint">{t('members.you')}</span> : null}
                    </span>
                    <span className="xs muted truncate">{row.email}</span>
                  </span>
                  <span className="person-row-side">
                    <span className="xs">{t(`role.${row.role}`)}</span>
                    {row.disabled ? <span className="xs warn-text">{t('users.disabled')}</span> : row.open === 0 ? <span className="xs warn-text">{t('people.noProject')}</span> : row.exceptions ? <span className="xs accent-text">{t('people.exceptions', { count: row.exceptions })}</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="small muted people-none">{t('people.none')}</div>
        )}
        <InvitationList invitations={invitations} me={me} />
      </aside>

      <section className="panel people-detail" aria-live="polite">
        {person ? (
          <>
            <header className="person-head">
              <button type="button" className="btn btn-sm btn-ghost people-back" onClick={() => pick(null)}>
                <Icon name="chevron" size={14} className="flip" />
                {t('people.back')}
              </button>
              <div className="person-head-main">
                <Avatar person={person} large />
                <div className="person-head-text">
                  <h3>{person.name}</h3>
                  <div className="small muted">{person.email}</div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <Chip tone={person.role === 'OWNER' ? 'accent' : 'muted'}>{t(`role.${person.role}`)}</Chip>
                    {person.disabled ? <Chip tone="warn">{t('users.disabled')}</Chip> : null}
                    <span className="xs muted">{person.lastLoginAt ? t('people.lastSeen', { when: format.ago(person.lastLoginAt) }) : t('people.neverSeen')}</span>
                    <span className="xs muted">{t('people.joined', { at: format.dateTime(person.createdAt) })}</span>
                  </div>
                </div>
                {editable ? <AccountActions key={person.id} person={person} onResult={(result) => setNotice({ id: person.id, result })} /> : null}
              </div>
              {!editable ? <Notice>{person.id === me.id ? t('people.readonly.self') : person.role === 'OWNER' ? t('people.readonly.owner') : t('people.readonly.rank')}</Notice> : null}
              {notice?.id === person.id ? <FormResultLine result={notice.result} /> : null}
            </header>
            <PersonAccess
              key={`${person.id}:${JSON.stringify([person.role, person.claims, person.assistant, person.allProjects, person.projects])}`}
              person={person}
              people={rows}
              catalog={catalog}
              me={me}
              own={own}
              editable={editable}
              onDirty={setDirty}
              onSaved={(result) => {
                setDirty(false);
                setNotice({ id: person.id, result });
                router.refresh();
              }}
            />
            <PersonHistory key={`history:${person.id}`} personId={person.id} />
          </>
        ) : (
          <Empty title={t('people.pick.title')} body={t('people.pick.body')} />
        )}
      </section>

      {adding ? <AddPersonDialog me={me} projects={catalog.projects} origin={origin} open={adding} onClose={() => setAdding(false)} /> : null}
      <Modal
        open={next !== null}
        onClose={() => setNext(null)}
        title={t('people.leave.title')}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setNext(null)}>
              {t('people.leave.stay')}
            </button>
            <button type="button" className="btn btn-danger" onClick={() => show(next?.id ?? null)}>
              {t('people.leave.discard')}
            </button>
          </>
        }
      >
        <p className="muted">{t('people.leave.body', { name: person?.name ?? '' })}</p>
      </Modal>
    </div>
  );
}
