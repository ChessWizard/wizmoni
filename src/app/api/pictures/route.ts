import { PICTURE_BYTES_MAX } from '@/core/pictures/model';
import { audit } from '@/services/audit/log';
import { apiAnyFeature } from '@/services/auth/guard';
import { readBody, uploadName } from '@/services/files/body';
import { PictureRefused, listPictures, savePicture } from '@/services/pictures/store';

export const dynamic = 'force-dynamic';

const FEATURES = ['bots.channels', 'sdk.setups'] as const;
const refused = (status: number, error: string, params: Record<string, string | number> = {}) => Response.json({ error, params }, { status });

export async function GET() {
  if (!(await apiAnyFeature(FEATURES))) return refused(403, 'pictures.error.forbidden');
  return Response.json({ pictures: await listPictures() }, { headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: Request) {
  const user = await apiAnyFeature(FEATURES);
  if (!user) return refused(403, 'pictures.error.forbidden');
  const name = uploadName(request) || 'picture';
  const data = await readBody(request, PICTURE_BYTES_MAX);
  if (!data) return refused(413, 'pictures.error.size', { name, limit: PICTURE_BYTES_MAX / 1_000_000 });
  try {
    const picture = await savePicture({ name, data, userId: user.id });
    await audit('pictures.added', { name: picture.name, type: picture.mediaType }, { userId: user.id });
    return Response.json({ picture });
  } catch (error) {
    if (error instanceof PictureRefused) return refused(422, error.key, error.params);
    throw error;
  }
}
