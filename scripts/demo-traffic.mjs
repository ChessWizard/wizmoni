#!/usr/bin/env node
/**
 * Demo traffic for wizmoni: streams, consumers and workers in the shape of an order
 * pipeline, running against a local NATS with JetStream. Nothing here talks to anything
 * but the NATS URL you give it.
 *
 *   docker compose -f docker-compose.dev.yml up -d
 *   npm run demo:nats                                  # nats://localhost:14222
 *   npm run demo:nats -- --rate 40 --fulfillers 3
 *
 * Streams
 *   INTAKE       intake.>       orders as they arrive (no size limit, on purpose)
 *   ORDERS       orders.>       accepted orders, one message per line item
 *   AUDIT        audit.>        intake and fulfilment records, written in batches
 *   ORDERS_DLQ   dlq.orders.>   line items that failed every attempt
 *
 * Workers. Each instance is its own NATS connection named <worker>-<n>, so wizmoni can
 * count instances with a connection name pattern such as fulfiller-*.
 *   intake        pulls INTAKE/intake              → publishes ORDERS and AUDIT
 *   fulfiller     push ORDERS/fulfiller (queue)    → publishes AUDIT, ORDERS_DLQ on failure
 *   audit-writer  pulls AUDIT/audit-writer in batches
 *
 * Every --every seconds the storefront bursts to --burst times the rate for --length
 * seconds: the fulfiller backlog grows, saturates and drains, which gives the rules, the
 * capacity planner and autoscale flows something to react to. Ctrl+C stops everything
 * and leaves the streams in place; --reset deletes the four demo streams first.
 *
 * A NATS restart does not stop the demo: connections reconnect, and each worker starts its
 * loop again, recreating the streams and consumers if the server came back without them.
 */
import { connect, delay, nanos } from '@nats-io/transport-node';
import { AckPolicy, DeliverPolicy, jetstream, jetstreamManager, StorageType } from '@nats-io/jetstream';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: process.env.NATS_URL ?? 'nats://localhost:14222' },
    rate: { type: 'string', default: '20' },
    burst: { type: 'string', default: '3' },
    every: { type: 'string', default: '180' },
    length: { type: 'string', default: '45' },
    intakes: { type: 'string', default: '1' },
    fulfillers: { type: 'string', default: '3' },
    fail: { type: 'string', default: '0.01' },
    reset: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (args.help) {
  console.log(`Usage: npm run demo:nats -- [options]

  --url <nats-url>      NATS to use (default nats://localhost:14222, or NATS_URL)
  --rate <n>            orders per second at rest (default 20)
  --burst <n>           rate multiplier during a burst (default 3)
  --every <seconds>     time between bursts (default 180)
  --length <seconds>    length of a burst (default 45)
  --intakes <n>         intake instances (default 1)
  --fulfillers <n>      fulfiller instances (default 3)
  --fail <ratio>        share of deliveries that always fail and end in the DLQ (default 0.01)
  --reset               delete the four demo streams before starting`);
  process.exit(0);
}

const RATE = Number(args.rate);
const BURST = Number(args.burst);
const EVERY_MS = Number(args.every) * 1000;
const LENGTH_MS = Number(args.length) * 1000;
const FAIL = Number(args.fail);

const STREAMS = [
  { name: 'INTAKE', subjects: ['intake.>'], max_age: nanos(24 * 3_600_000) },
  { name: 'ORDERS', subjects: ['orders.>'], max_age: nanos(24 * 3_600_000), max_bytes: 512 * 1024 * 1024 },
  { name: 'AUDIT', subjects: ['audit.>'], max_age: nanos(24 * 3_600_000) },
  { name: 'ORDERS_DLQ', subjects: ['dlq.orders.>'], max_age: nanos(7 * 24 * 3_600_000) },
];

const CONSUMERS = [
  { stream: 'INTAKE', durable_name: 'intake', max_ack_pending: 1000, ack_wait: nanos(30_000) },
  {
    stream: 'ORDERS',
    durable_name: 'fulfiller',
    deliver_subject: 'deliver.orders.fulfiller',
    deliver_group: 'fulfiller',
    max_ack_pending: 200,
    max_deliver: 5,
    ack_wait: nanos(30_000),
  },
  { stream: 'AUDIT', durable_name: 'audit-writer', max_ack_pending: 5000, ack_wait: nanos(60_000) },
];

const CHANNELS = ['web', 'mobile', 'partner'];
const TENANTS = ['tenant-acme', 'tenant-globex', 'tenant-initech', 'tenant-umbrella', 'tenant-hooli'];
const STATUSES = ['placed', 'paid', 'packed', 'cancelled'];
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const between = (min, max) => min + Math.random() * (max - min);

const stats = { published: 0, accepted: 0, fulfilled: 0, retried: 0, deadLettered: 0, logged: 0 };
const connections = [];
let stopping = false;

async function open(name) {
  const nc = await connect({ servers: args.url, name, maxReconnectAttempts: -1 });
  connections.push(nc);
  return nc;
}

/** Creates the demo streams and consumers that are missing; with reset, deletes the streams first. */
async function ensure(nc, reset = false) {
  const jsm = await jetstreamManager(nc);
  for (const stream of STREAMS) {
    if (reset) await jsm.streams.delete(stream.name).catch(() => undefined);
    const config = { ...stream, storage: StorageType.File };
    await jsm.streams.add(config).catch(async () => jsm.streams.update(stream.name, config));
  }
  for (const { stream, ...consumer } of CONSUMERS) {
    const config = { ...consumer, ack_policy: AckPolicy.Explicit, deliver_policy: DeliverPolicy.All };
    await jsm.consumers.add(stream, config).catch(async (error) => {
      if (!String(error).includes('already')) throw error;
    });
  }
}

async function setup() {
  const nc = await open('demo-setup');
  await ensure(nc, args.reset);
  await nc.close();
  connections.splice(connections.indexOf(nc), 1);
}

/**
 * Runs a worker's loop until the demo stops. When the loop fails or its consumer closes,
 * as it does while NATS restarts, it waits, recreates whatever the server lost and starts
 * the loop again on the same connection, which reconnects by itself.
 */
async function supervise(name, nc, loop) {
  while (!stopping) {
    try {
      await loop();
    } catch (error) {
      if (stopping) return;
      console.error(`${name}: ${error.message}; starting again in 2 s`);
    }
    if (stopping) return;
    await delay(2_000);
    await ensure(nc).catch(() => undefined);
  }
}

/** An order of a realistic size, with obviously fake data. */
function order() {
  const id = randomUUID();
  return {
    id,
    channel: pick(CHANNELS),
    tenant: pick(TENANTS),
    receivedAt: new Date().toISOString(),
    items: Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => ({
      id: randomUUID(),
      status: pick(STATUSES),
      sku: `demo-sku-${Math.floor(Math.random() * 10_000)}`,
      quantity: 1 + Math.floor(Math.random() * 4),
      price: { amount: Math.round(between(5, 500) * 100) / 100, currency: 'EUR' },
      padding: 'x'.repeat(Math.floor(between(300, 900))),
    })),
  };
}

async function storefront() {
  const nc = await open('storefront');
  const js = jetstream(nc);
  const started = Date.now();
  let owed = 0;
  while (!stopping) {
    const phase = (Date.now() - started) % EVERY_MS;
    const rate = phase >= EVERY_MS - LENGTH_MS ? RATE * BURST : RATE;
    owed += rate / 10;
    const sends = [];
    while (owed >= 1) {
      owed -= 1;
      const body = order();
      sends.push(js.publish(`intake.${body.channel}.${body.tenant}`, encoder.encode(JSON.stringify(body))).then(() => stats.published++));
    }
    await Promise.allSettled(sends);
    await delay(100);
  }
}

async function intake(index) {
  const nc = await open(`intake-${index}`);
  const js = jetstream(nc);
  await supervise(`intake-${index}`, nc, async () => {
    const consumer = await js.consumers.get('INTAKE', 'intake');
    const messages = await consumer.consume({ max_messages: 100 });
    for await (const message of messages) {
      const body = JSON.parse(decoder.decode(message.data));
      await delay(between(2, 8));
      for (const item of body.items) {
        const line = { id: item.id, order: body.id, tenant: body.tenant, channel: body.channel, status: item.status, at: body.receivedAt };
        await js.publish(`orders.${item.status}.${body.tenant}`, encoder.encode(JSON.stringify(line)));
      }
      await js.publish('audit.intake', encoder.encode(JSON.stringify({ order: body.id, tenant: body.tenant, items: body.items.length })));
      message.ack();
      stats.accepted++;
    }
  });
}

/** Deliveries take 60–200 ms each and three run at once, about 23 per second per instance. */
async function fulfiller(index) {
  const nc = await open(`fulfiller-${index}`);
  const js = jetstream(nc);
  const SLOTS = 3;
  let busy = 0;
  const waiters = [];
  const acquire = () => (busy < SLOTS ? (busy++, Promise.resolve()) : new Promise((resolve) => waiters.push(resolve)));
  const release = () => (waiters.length ? waiters.shift()() : busy--);

  const deliver = async (message) => {
    try {
      const event = JSON.parse(decoder.decode(message.data));
      await delay(between(60, 200));
      const failsForGood = Number.parseInt(event.id.slice(0, 4), 16) / 0xffff < FAIL;
      if (failsForGood) {
        if (message.info.deliveryCount >= 3) {
          await js.publish(`dlq.orders.${event.tenant}`, encoder.encode(JSON.stringify({ ...event, error: 'warehouse API answered 500', attempts: message.info.deliveryCount })));
          message.term('dead-lettered');
          stats.deadLettered++;
        } else {
          message.nak(2_000);
          stats.retried++;
        }
        return;
      }
      await js.publish('audit.fulfilment', encoder.encode(JSON.stringify({ item: event.id, tenant: event.tenant, status: 200 })));
      message.ack();
      stats.fulfilled++;
    } catch (error) {
      if (!stopping) console.error(`fulfiller-${index}: ${error.message}`);
    } finally {
      release();
    }
  };

  await supervise(`fulfiller-${index}`, nc, async () => {
    const consumer = await js.consumers.getPushConsumer('ORDERS', 'fulfiller');
    const messages = await consumer.consume();
    for await (const message of messages) {
      await acquire();
      void deliver(message);
    }
  });
}

/** Logs are written in batches, like a ClickHouse batcher: up to 500 every second. */
async function auditWriter() {
  const nc = await open('audit-writer-1');
  const js = jetstream(nc);
  await supervise('audit-writer-1', nc, async () => {
    const consumer = await js.consumers.get('AUDIT', 'audit-writer');
    while (!stopping) {
      const batch = await consumer.fetch({ max_messages: 500, expires: 1_000 });
      for await (const message of batch) {
        message.ack();
        stats.logged++;
      }
      await delay(1_000);
    }
  });
}

function report() {
  const line = Object.entries(stats)
    .map(([key, value]) => `${key}=${value}`)
    .join('  ');
  console.log(`${new Date().toISOString().slice(11, 19)}  ${line}`);
}

async function stop() {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping: draining connections, streams stay in place.');
  await Promise.allSettled(connections.map((nc) => nc.drain()));
  process.exit(0);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await setup();
console.log(`Demo traffic on ${args.url}: ${RATE}/s, ×${BURST} for ${LENGTH_MS / 1000}s every ${EVERY_MS / 1000}s. Ctrl+C stops.`);
const workers = [storefront(), auditWriter()];
for (let index = 1; index <= Number(args.intakes); index++) workers.push(intake(index));
for (let index = 1; index <= Number(args.fulfillers); index++) workers.push(fulfiller(index));
setInterval(report, 10_000).unref();
await Promise.all(workers).catch((error) => {
  if (stopping) return;
  console.error(error);
  process.exit(1);
});
