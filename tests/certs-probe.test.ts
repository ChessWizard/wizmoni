import type { AddressInfo, Server, Socket } from 'node:net';
import { createServer as createNetServer } from 'node:net';
import tls from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import type { CertificateProtocol, CertificateTarget } from '@/core/certs/targets';
import type { CertificateCheck } from '@/core/certs/types';
import { certExpiry, certHandshake, certInvalid } from '@/core/rules/cert-rules';
import type { RuleContext, RuleParams } from '@/core/rules/types';
import type { CheckMaterial } from '@/services/certs/check';
import { checkTargets } from '@/services/certs/check';
import { probe } from '@/services/certs/probe';
import type { TestCert } from './fixtures/x509';
import { DAY, makeCa, makeCert } from './fixtures/x509';

const ca = makeCa('Probe Test Root');
const otherCa = makeCa('Unrelated Root');
const ipCert = makeCert({ cn: 'nats-1', ips: ['127.0.0.1', '10.20.30.40'], dns: ['nats-1.internal'], issuer: ca });
const dnsCert = makeCert({ cn: 'localhost', dns: ['localhost', '*.svc.internal'], issuer: ca });
const wrongHost = makeCert({ cn: 'elsewhere', ips: ['10.9.9.9'], dns: ['elsewhere.internal'], issuer: ca });
const expired = makeCert({ cn: 'old', ips: ['127.0.0.1'], issuer: ca, notBefore: new Date(Date.now() - 400 * DAY), notAfter: new Date(Date.now() - 2 * DAY) });
const soon = makeCert({ cn: 'soon', ips: ['127.0.0.1'], issuer: ca, notAfter: new Date(Date.now() + 5 * DAY) });
const foreign = makeCert({ cn: 'foreign', ips: ['127.0.0.1'], issuer: otherCa });

interface Recorder {
  connections: number;
  secured: number;
  errors: string[];
}

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(() => resolve(null)))));
});

function listen(server: Server): Promise<number> {
  servers.push(server);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
}

function secureContext(cert: TestCert) {
  return tls.createSecureContext({ key: cert.keyPem, cert: cert.pem });
}

function upgrade(socket: Socket, cert: TestCert, recorder: Recorder): void {
  const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: secureContext(cert) });
  secure.on('secure', () => {
    recorder.secured += 1;
  });
  secure.on('error', (error) => recorder.errors.push(error.message));
  secure.on('data', () => undefined);
}

async function tlsServer(cert: TestCert): Promise<{ port: number; recorder: Recorder }> {
  const recorder: Recorder = { connections: 0, secured: 0, errors: [] };
  const server = tls.createServer({ key: cert.keyPem, cert: cert.pem });
  server.on('connection', () => {
    recorder.connections += 1;
  });
  server.on('secureConnection', (socket) => {
    recorder.secured += 1;
    socket.on('error', (error) => recorder.errors.push(error.message));
    socket.resume();
  });
  server.on('tlsClientError', (error) => recorder.errors.push(`tlsClientError: ${error.message}`));
  return { port: await listen(server), recorder };
}

async function natsServer(cert: TestCert, mode: 'info' | 'first' | 'plain'): Promise<{ port: number; recorder: Recorder }> {
  const recorder: Recorder = { connections: 0, secured: 0, errors: [] };
  const server = createNetServer((socket) => {
    recorder.connections += 1;
    socket.on('error', (error) => recorder.errors.push(error.message));
    if (mode === 'plain') {
      socket.write('INFO {"server_id":"T","tls_required":false}\r\n');
      socket.resume();
      return;
    }
    if (mode === 'info') socket.write('INFO {"server_id":"T","tls_required":true}\r\n');
    upgrade(socket, cert, recorder);
  });
  return { port: await listen(server), recorder };
}

async function postgresServer(cert: TestCert, answer: 'S' | 'N'): Promise<{ port: number; recorder: Recorder }> {
  const recorder: Recorder = { connections: 0, secured: 0, errors: [] };
  const server = createNetServer((socket) => {
    recorder.connections += 1;
    socket.on('error', (error) => recorder.errors.push(error.message));
    socket.once('data', (chunk) => {
      if (chunk.length !== 8 || chunk.readUInt32BE(4) !== 80877103) {
        recorder.errors.push('not an SSLRequest');
        socket.destroy();
        return;
      }
      socket.write(answer);
      if (answer === 'S') upgrade(socket, cert, recorder);
      else socket.resume();
    });
  });
  return { port: await listen(server), recorder };
}

function target(port: number, protocol: CertificateProtocol, extra: Partial<CertificateTarget> = {}): CertificateTarget {
  return { host: '127.0.0.1', port, role: 'client', protocol, tls: { ca: '', cert: '', serverName: '', insecure: false }, keyField: 'clientKey', verify: true, required: true, ...extra };
}

const material = (trust: string[] = []): CheckMaterial => ({ secret: {}, trust, client: null });
const fast = { retryDelayMs: 20, natsInfoWaitMs: 300, timeoutMs: 3_000, closeWaitMs: 500, force: true };

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 150));
}

function context<P extends RuleParams>(certificates: CertificateCheck[], params: P): RuleContext<P> {
  return { certificates, params } as unknown as RuleContext<P>;
}

async function checkOne(item: CertificateTarget, trust: string[] = [], previous: CertificateCheck[] = []): Promise<CertificateCheck> {
  const [result] = await checkTargets([item], material(trust), previous, fast);
  return result.check;
}

describe('certificate probe', () => {
  it('keeps the last reading while the customer whose server it is on is not connected', async () => {
    const { port } = await natsServer(ipCert, 'info');
    const read = await checkOne(target(port, 'nats'), [ca.pem]);
    const host = 'events.abcdefghjkmnpq.agent.internal';
    const away = await checkOne(target(4222, 'nats', { host }));
    expect(away).toMatchObject({ status: 'unreachable', streak: 1 });
    const before = { ...read, address: `${host}:4222` };
    expect(await checkOne(target(4222, 'nats', { host }), [], [before])).toEqual(before);
    expect(await checkOne(target(4222, 'nats', { host }), [], [away])).toEqual(away);
  });

  it('matches an IP address against the IP SANs without SNI over the NATS INFO path', async () => {
    const { port, recorder } = await natsServer(ipCert, 'info');
    const check = await checkOne(target(port, 'nats'), [ca.pem]);
    expect(check.status).toBe('valid');
    expect(check.problems).toEqual([]);
    expect(check.identity).toBe('127.0.0.1');
    expect(check.sni).toBeNull();
    expect(check.authorized).toBe(true);
    expect(check.altNames).toContain('127.0.0.1');
    expect(check.trust).toBe('configured');
    await settle();
    expect(recorder.errors).toEqual([]);
    expect(recorder.connections).toBe(1);
    expect(certInvalid.evaluate(context([check], certInvalid.defaults))).toEqual([]);
  });

  it('matches a host name against the DNS SANs and sends SNI', async () => {
    const { port, recorder } = await tlsServer(dnsCert);
    const check = await checkOne(target(port, 'tls', { host: 'localhost' }), [ca.pem]);
    expect(check.status).toBe('valid');
    expect(check.sni).toBe('localhost');
    await settle();
    expect(recorder.errors).toEqual([]);
  });

  it('starts TLS on the same connection when a NATS server waits for the client hello first', async () => {
    const { port, recorder } = await natsServer(ipCert, 'first');
    const check = await checkOne(target(port, 'nats'), [ca.pem]);
    expect(check.status).toBe('valid');
    await settle();
    expect(recorder.connections).toBe(1);
    expect(recorder.secured).toBe(1);
    expect(recorder.errors).toEqual([]);
  });

  it('completes the handshake and closes without EOF noise on a TLS server', async () => {
    const { port, recorder } = await tlsServer(ipCert);
    for (let index = 0; index < 3; index++) await checkOne(target(port, 'tls'), [ca.pem]);
    await settle();
    expect(recorder.secured).toBe(3);
    expect(recorder.errors).toEqual([]);
  });

  it('reports a name that is not in the certificate as wrong-host after two attempts agree', async () => {
    const { port } = await tlsServer(wrongHost);
    const check = await checkOne(target(port, 'tls'), [ca.pem]);
    expect(check.status).toBe('problem');
    expect(check.problems.map((problem) => problem.code)).toEqual(['wrong-host']);
    expect(check.attempts).toBe(2);
    expect(check.confirmed).toBe(true);
    const hits = certInvalid.evaluate(context([check], certInvalid.defaults));
    expect(hits).toHaveLength(1);
    expect(String(hits[0].params?.reason)).toContain('wrong-host');
  });

  it('reports an expired certificate through the expiry rule only', async () => {
    const { port } = await tlsServer(expired);
    const check = await checkOne(target(port, 'tls'), [ca.pem]);
    expect(check.problems.map((problem) => problem.code)).toContain('expired');
    expect(certInvalid.evaluate(context([check], certInvalid.defaults))).toEqual([]);
    const hits = certExpiry.evaluate(context([check], certExpiry.defaults));
    expect(hits[0].severity).toBe('CRIT');
    expect(hits.map((hit) => hit.subject)).toContain(`cert:127.0.0.1:${port}:final`);
  });

  it('raises untrusted without the CA and clears it once the CA is added', async () => {
    const { port } = await tlsServer(ipCert);
    const before = await checkOne(target(port, 'tls'));
    expect(before.problems.map((problem) => problem.code)).toEqual(['untrusted']);
    expect(before.confirmed).toBe(true);
    expect(certInvalid.evaluate(context([before], certInvalid.defaults))).toHaveLength(1);
    const after = await checkOne(target(port, 'tls'), [ca.pem]);
    expect(after.status).toBe('valid');
    expect(after.problems).toEqual([]);
    expect(certInvalid.evaluate(context([after], certInvalid.defaults))).toEqual([]);
  });

  it('keeps a certificate from another CA untrusted even with the configured CA', async () => {
    const { port } = await tlsServer(foreign);
    const check = await checkOne(target(port, 'tls'), [ca.pem]);
    expect(check.problems.map((problem) => problem.code)).toEqual(['untrusted']);
  });

  it('skips verification problems when the resource turned verification off', async () => {
    const { port } = await tlsServer(foreign);
    const check = await checkOne(target(port, 'tls', { verify: false }));
    expect(check.status).toBe('valid');
    expect(check.authorized).toBeNull();
  });

  it('applies the per-certificate expiry steps', async () => {
    const { port } = await tlsServer(soon);
    const check = await checkOne(target(port, 'tls'), [ca.pem]);
    expect(certExpiry.evaluate(context([check], certExpiry.defaults))[0].severity).toBe('CRIT');
    expect(certExpiry.evaluate(context([{ ...check, alert: { mode: 'custom', infoDays: 10, warnDays: 3, critDays: 1, finalDays: 0 } }], certExpiry.defaults))[0].severity).toBe('INFO');
    expect(certExpiry.evaluate(context([{ ...check, alert: { mode: 'off' } }], certExpiry.defaults))).toEqual([]);
  });

  it('speaks the PostgreSQL SSLRequest before TLS', async () => {
    const { port, recorder } = await postgresServer(ipCert, 'S');
    const check = await checkOne(target(port, 'postgres'), [ca.pem]);
    expect(check.status).toBe('valid');
    await settle();
    expect(recorder.errors).toEqual([]);
  });

  it('treats a server without TLS as no reading when TLS is optional and as a failure when it is required', async () => {
    const pg = await postgresServer(ipCert, 'N');
    expect(await checkTargets([target(pg.port, 'postgres', { required: false })], material(), [], fast)).toEqual([]);
    const nats = await natsServer(ipCert, 'plain');
    expect(await checkTargets([target(nats.port, 'nats', { required: false })], material(), [], fast)).toEqual([]);
    const required = await checkOne(target(pg.port, 'postgres'));
    expect(required.status).toBe('unreachable');
    expect(required.failure?.stage).toBe('no-tls');
  });

  it('does not raise a finding for a single failed handshake', async () => {
    const recorder: Recorder = { connections: 0, secured: 0, errors: [] };
    const server = tls.createServer({ key: ipCert.keyPem, cert: ipCert.pem });
    server.on('connection', (socket) => {
      recorder.connections += 1;
      if (recorder.connections === 1) socket.destroy();
    });
    server.on('secureConnection', (socket) => socket.resume());
    server.on('tlsClientError', () => undefined);
    const port = await listen(server);
    const check = await checkOne(target(port, 'tls'), [ca.pem]);
    expect(check.status).toBe('valid');
    expect(check.attempts).toBe(2);
    expect(check.recovered).not.toBeNull();
    expect(certHandshake.evaluate(context([check], certHandshake.defaults))).toEqual([]);
    expect(certInvalid.evaluate(context([check], certInvalid.defaults))).toEqual([]);
  });

  it('needs the configured number of failed hourly checks before the handshake rule fires', async () => {
    const closed = createNetServer((socket) => socket.destroy());
    const port = await listen(closed);
    const first = await checkOne(target(port, 'tls'), [ca.pem]);
    expect(first.status).toBe('unreachable');
    expect(first.streak).toBe(1);
    expect(certHandshake.evaluate(context([first], certHandshake.defaults))).toEqual([]);
    const second = await checkOne(target(port, 'tls'), [ca.pem], [first]);
    expect(second.streak).toBe(2);
    expect(certHandshake.evaluate(context([second], certHandshake.defaults))).toHaveLength(1);
  });

  it('separates a refused connection from a certificate problem', async () => {
    const closed = createNetServer();
    const port = await listen(closed);
    await new Promise((resolve) => closed.close(() => resolve(null)));
    const result = await probe({ host: '127.0.0.1', port, protocol: 'tls', identity: '127.0.0.1', sni: null, ca: [], timeoutMs: 2_000 });
    expect(result.kind).toBe('failed');
    if (result.kind === 'failed') expect(result.stage).toBe('connect');
  });
});
