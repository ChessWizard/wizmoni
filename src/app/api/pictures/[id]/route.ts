import { pictureFile } from '@/core/pictures/model';
import { audit } from '@/services/audit/log';
import { apiAccess, apiAnyFeature } from '@/services/auth/guard';
import { fileResponse } from '@/services/files/respond';
import { PictureRefused, dropPicture, pictureContent } from '@/services/pictures/store';

export const dynamic = 'force-dynamic';

const mayLook = async () => Boolean((await apiAccess('bots', 'view')) ?? (await apiAccess('sdk', 'view')));

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await mayLook())) return new Response('unauthorized', { status: 401 });
  const picture = await pictureContent((await params).id);
  if (!picture) return new Response('not found', { status: 404 });
  return fileResponse({ body: picture.data, mediaType: picture.mediaType, name: pictureFile(`${picture.id}.${picture.name.split('.').at(-1) ?? ''}`) });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await apiAnyFeature(['bots.channels', 'sdk.setups']);
  if (!user) return Response.json({ error: 'pictures.error.forbidden', params: {} }, { status: 403 });
  try {
    const dropped = await dropPicture((await params).id);
    if (dropped) await audit('pictures.deleted', { name: dropped.name }, { userId: user.id });
    return Response.json({ ok: Boolean(dropped) });
  } catch (error) {
    if (error instanceof PictureRefused) return Response.json({ error: error.key, params: error.params }, { status: 409 });
    throw error;
  }
}
