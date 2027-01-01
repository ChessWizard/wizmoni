import { cleanPublicUrl, publicUrl } from '@/services/paths';

/** Where sites and servers reach the API: its own address when one is set, otherwise the domain of the console. */
export function apiUrl(): string | null {
  const own = cleanPublicUrl(process.env.WIZMONI_API_URL);
  if (own) return own;
  const panel = publicUrl();
  if (!panel) return null;
  try {
    return new URL(panel).origin;
  } catch {
    return null;
  }
}
