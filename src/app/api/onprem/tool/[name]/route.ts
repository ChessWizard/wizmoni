import { API_HEADERS, refuse } from '@/services/onprem/api';
import { readTool } from '@/services/onprem/tool';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }): Promise<Response> {
  const { name } = await params;
  const tool = await readTool(name);
  if (!tool) return refuse('There is no such file.', 404, 'file');
  return new Response(tool.data, { headers: { ...API_HEADERS, 'content-type': 'text/plain; charset=utf-8', 'content-length': String(tool.data.byteLength), 'x-wizmoni-sha256': tool.sha256 } });
}
