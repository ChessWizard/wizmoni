import { AsyncResource } from 'node:async_hooks';
import type { AddressInfo, Socket } from 'node:net';
import { connect as connectTcp, createServer } from 'node:net';
import type { ConnectionOptions } from 'node:tls';
import { connect as connectTls } from 'node:tls';
import { remoteTarget } from '@/core/remote/model';
import { RemoteSocket } from '@/services/remote/tunnel';

export interface Place {
  host: string;
  port: number;
}

export function isTunnelled(host: string): boolean {
  return remoteTarget(host.replace(/^\[|\]$/g, '')) !== null;
}

export function isTunnelledUrl(url: string): boolean {
  try {
    return isTunnelled(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function newTunnelSocket(): Socket {
  return new RemoteSocket() as unknown as Socket;
}

export function dial(place: Place): Socket {
  return isTunnelled(place.host) ? newTunnelSocket().connect(place.port, place.host) : connectTcp(place);
}

export function dialTls(place: Place, options: ConnectionOptions): ReturnType<typeof connectTls> {
  return isTunnelled(place.host) ? connectTls({ ...options, host: undefined, port: undefined, socket: dial(place) }) : connectTls({ ...options, ...place });
}

export function httpConnection(url: URL, tls: ConnectionOptions): { createConnection?: () => Socket; defaultPort?: number } {
  const host = url.hostname;
  if (!isTunnelled(host)) return {};
  const secure = url.protocol === 'https:';
  const defaultPort = secure ? 443 : 80;
  const place = { host, port: Number(url.port) || defaultPort };
  return { defaultPort, createConnection: () => (secure ? dialTls(place, { ...tls, servername: tls.servername || host }) : dial(place)) };
}

export async function withForward<T>(place: Place, connections: number, work: (near: Place) => Promise<T>): Promise<T> {
  if (!isTunnelled(place.host)) return work(place);
  let left = connections;
  let failure: Error | null = null;
  const open = new Set<Socket>();
  const join = AsyncResource.bind((near: Socket) => {
    if (left <= 0) {
      near.destroy();
      return;
    }
    left -= 1;
    const far = dial(place);
    open.add(near).add(far);
    near.on('error', () => undefined);
    far.on('error', (error) => {
      failure ??= error;
    });
    near.once('close', () => {
      open.delete(near);
      if (!far.destroyed) far.destroy();
    });
    far.once('close', () => {
      open.delete(far);
      near.destroySoon();
    });
    near.pipe(far);
    far.pipe(near);
  });
  const server = createServer(join);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    return await work({ host: '127.0.0.1', port: (server.address() as AddressInfo).port });
  } catch (error) {
    throw failure ?? error;
  } finally {
    server.close();
    for (const socket of open) socket.destroy();
  }
}
