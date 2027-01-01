import { withBasePath } from './base-path';

/**
 * Writes where the screen stands into the address bar without loading anything. A path gets the
 * path wizmoni is served under: without it the next refresh would ask the proxy for an address
 * that is not wizmoni's. A URL made from the current address already has it.
 */
export function showAddress(address: string | URL): void {
  const next = new URL(typeof address === 'string' ? withBasePath(address) : address, window.location.href);
  if (next.href !== window.location.href) window.history.replaceState(null, '', next);
}
