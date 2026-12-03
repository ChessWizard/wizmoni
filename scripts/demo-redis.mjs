#!/usr/bin/env node
/**
 * Demo cache traffic for wizmoni against the Redis in docker-compose.dev.yml: stock
 * lookups that mostly hit, sometimes miss and fill the cache, with keys that expire. Every
 * --every seconds a burst writes large values so memory climbs and keys are evicted. It
 * talks to nothing but the Redis URL you give it.
 *
 *   docker compose -f docker-compose.dev.yml up -d redis
 *   npm run demo:redis
 *   npm run demo:redis -- --rate 200
 */
import { connect } from 'node:net';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: process.env.REDIS_URL ?? 'redis://localhost:16379' },
    password: { type: 'string', default: process.env.REDIS_PASSWORD ?? 'wizmoni-dev' },
    rate: { type: 'string', default: '80' },
    every: { type: 'string', default: '240' },
    help: { type: 'boolean', default: false },
  },
});

if (args.help) {
  console.log(`Usage: npm run demo:redis -- [options]

  --url <redis-url>     Redis to use (default redis://localhost:16379, or REDIS_URL)
  --password <text>     its password (default the dev compose one, or REDIS_PASSWORD)
  --rate <n>            lookups per second (default 80)
  --every <seconds>     time between bursts of large writes (default 240)`);
  process.exit(0);
}

const url = new URL(args.url);
const rate = Math.max(1, Number(args.rate));
const encode = (parts) => `*${parts.length}\r\n${parts.map((part) => `$${Buffer.byteLength(String(part))}\r\n${part}\r\n`).join('')}`;

const socket = connect({ host: url.hostname, port: Number(url.port) || 6379 });
socket.on('data', () => undefined);
socket.on('error', (error) => {
  console.error(`redis: ${error.message}`);
  process.exit(1);
});
socket.write(encode(['AUTH', args.password]));

let sent = 0;
const products = 2_000;
setInterval(() => {
  const batch = [];
  for (let index = 0; index < rate / 10; index += 1) {
    const product = Math.floor(Math.random() ** 2 * products);
    batch.push(encode(['GET', `stock:${product}`]));
    if (Math.random() < 0.25) {
      batch.push(encode(['SET', `stock:${product}`, JSON.stringify({ product, units: Math.floor(Math.random() * 500), at: Date.now() }), 'EX', String(30 + Math.floor(Math.random() * 90))]));
    }
    if (Math.random() < 0.05) batch.push(encode(['INCR', `orders:${new Date().toISOString().slice(0, 13)}`]));
  }
  sent += batch.length;
  socket.write(batch.join(''));
}, 100);

setInterval(() => {
  const value = 'x'.repeat(64 * 1024);
  const writes = [];
  for (let index = 0; index < 400; index += 1) writes.push(encode(['SET', `report:${Date.now()}:${index}`, value, 'EX', '600']));
  socket.write(writes.join(''));
  console.log('burst: 400 large values written');
}, Number(args.every) * 1000).unref();

setInterval(() => console.log(`${sent} commands sent`), 10_000).unref();
