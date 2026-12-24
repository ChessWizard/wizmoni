export function fileResponse(name: string, data: Uint8Array<ArrayBuffer>, type = 'application/octet-stream'): Response {
  const ascii = name.replace(/[^\x20-\x7e]|"/g, '_');
  return new Response(data, {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Content-Length': String(data.byteLength),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  });
}
