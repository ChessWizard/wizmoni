import { redirect } from 'next/navigation';
import type { Permission } from '@/core/auth/roles';
import { can } from '@/core/auth/roles';
import type { SignedInUser } from './session';
import { currentUser } from './session';

export class Forbidden extends Error {
  constructor() {
    super('forbidden');
    this.name = 'Forbidden';
  }
}

/** For screens: the signed-in user, or a redirect to sign-in. */
export async function requireUser(): Promise<SignedInUser> {
  const user = await currentUser();
  if (!user) redirect('/login');
  return user;
}

/** For server actions and route handlers: the user if they hold the permission, else it throws. */
export async function requirePermission(permission: Permission): Promise<SignedInUser> {
  const user = await currentUser();
  if (!user || !can(user.role, permission)) throw new Forbidden();
  return user;
}

export async function apiUser(permission: Permission = 'view'): Promise<SignedInUser | null> {
  const user = await currentUser();
  if (!user || !can(user.role, permission)) return null;
  return user;
}
