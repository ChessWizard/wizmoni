export const PULL_PATH = '/api/env/pull';
export const PULL_REFUSED = 'A valid environment token is required.';

export type PullAnswer = { state: 'ok' } | { state: 'foreign'; status: string } | { state: 'lost' };

/** Only wizmoni refuses a request without a key in these words, so any other answer comes from something in front of it. */
export function readPullAnswer(status: number, body: unknown): PullAnswer {
  const refused = status === 401 && typeof body === 'object' && body !== null && 'error' in body && body.error === PULL_REFUSED;
  return refused ? { state: 'ok' } : { state: 'foreign', status: status ? `HTTP ${status}` : 'HTTP 3xx' };
}

/** What nginx needs so that every address of wizmoni reaches it when it is served under a path. */
export function nginxLocation(basePath: string, port = 3200): string {
  return `location ${basePath || '/'} {
    client_max_body_size 100m;
    proxy_pass http://127.0.0.1:${port};
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}`;
}
