const INTERNAL_PATH = /^\/p\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*\/?(\?[A-Za-z0-9._~\-&=%+:,]*)?$/;

const BOT_PATH = /^\/bots(\/[A-Za-z0-9_-]+)*\/?(\?[A-Za-z0-9._~\-&=%+:,]*)?$/;

/** A path inside a wizmoni project: plain segments (none of them `.` or `..`) and a plain query string, nothing that could leave the site. */
export function isProjectPath(path: string): boolean {
  if (!INTERNAL_PATH.test(path)) return false;
  return !path.split('?')[0].split('/').some((segment) => segment === '.' || segment === '..');
}

export function isPanelPath(path: string): boolean {
  return isProjectPath(path) || BOT_PATH.test(path);
}
