'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';

export async function setRail(state: 'open' | 'closed'): Promise<void> {
  (await cookies()).set('wizmoni_rail', state, { path: '/', maxAge: 31_536_000, sameSite: 'lax' });
  revalidatePath('/', 'layout');
}
