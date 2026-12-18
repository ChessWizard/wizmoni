import { revalidatePath as nextRevalidatePath } from 'next/cache';
import { actingUser } from '@/services/auth/acting';

export function revalidatePath(path: string, type?: 'layout' | 'page'): void {
  try {
    nextRevalidatePath(path, type);
  } catch (error) {
    if (!actingUser()) throw error;
  }
}
