export async function readStream<T>(body: ReadableStream<Uint8Array>, onChunk: (chunk: T) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const data = buffer.slice(0, boundary).split('\n').find((line) => line.startsWith('data: '));
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
      if (data) onChunk(JSON.parse(data.slice(6)) as T);
    }
  }
}
