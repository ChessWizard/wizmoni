import { describe, expect, it } from 'vitest';
import { natsConnectOptions, serverNameOptions } from '@/services/nats/client';

const cert = { subject: { CN: 'nats-1' }, subjectaltname: 'DNS:nats-1, IP Address:10.164.0.11' } as never;

describe('NATS client TLS server name', () => {
  it('verifies the certificate against the configured name instead of the address', () => {
    const byName = serverNameOptions(' nats-1. ');
    expect(byName.servername).toBe('nats-1');
    expect(byName.checkServerIdentity?.('internal-host-name', cert)).toBeUndefined();
    expect(serverNameOptions('other')?.checkServerIdentity?.('nats-1', cert)).toBeInstanceOf(Error);
    const byIp = serverNameOptions('10.164.0.11');
    expect(byIp.servername).toBeUndefined();
    expect(byIp.checkServerIdentity?.('internal-host-name', cert)).toBeUndefined();
    expect(serverNameOptions('')).toEqual({});
  });

  it('passes the name to the connection only when TLS is used', () => {
    const config = (serverUrl: string, serverName: string) => ({ serverUrl, authMode: 'none', clientTls: { ca: '', cert: '', serverName, insecure: false } }) as never;
    expect(natsConnectOptions(config('tls://internal-host-name:4222', 'nats-1'), {} as never).tls).toMatchObject({ servername: 'nats-1' });
    expect(natsConnectOptions(config('nats://internal-host-name:4222', 'nats-1'), {} as never).tls).toBeUndefined();
  });
});
