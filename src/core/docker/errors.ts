export type DockerGap = 'socketMissing' | 'socketDenied' | 'oldAgent';

/** The three reasons for no answer from Docker that have a fix wizmoni can name. */
export function dockerGap(error: string | null | undefined): DockerGap | null {
  if (!error) return null;
  if (/\b(?:ENOENT|ECONNREFUSED)\b.*\.sock\b/.test(error)) return 'socketMissing';
  if (/\bEACCES\b.*\.sock\b/.test(error)) return 'socketDenied';
  return /this request to docker is not allowed/i.test(error) ? 'oldAgent' : null;
}
