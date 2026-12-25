import { toolResponse } from '@/services/onprem/api';
import { toolFile } from '@/services/onprem/tool';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ name: string; file: string }> }): Promise<Response> {
  const { name, file } = await params;
  return toolResponse(await toolFile(name, file));
}
