import { createHash, createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XHubError, createXHubClient, type CreatePaymentInput, type Payment, type SheetStepsBody } from '@x_hub/sdk-game/server';
import { createApp, type AppDeps } from '../../examples/node/server.js';

const SECRET = 'whsec_test';

interface FakeXHub {
  created: CreatePaymentInput[];
  status: string;
  readFails: number;
  reads: number;
  methods?: Record<string, unknown>[];
  methodsError?: Error;
  methodsReads: number;
  expiresAt?: string;
  sbpLink: string | null;
  linkFails: number;
  linkReads: string[];
  batches: SheetStepsBody[];
  stepsError?: Error;
  createPayment(input: CreatePaymentInput): Promise<Payment>;
  getPayment(id: string): Promise<Payment>;
  getSbpLink(id: string): Promise<string | null>;
  listPaymentMethods(): Promise<Record<string, unknown>[]>;
  sendSheetSteps(body: SheetStepsBody, receivedAt: number): Promise<void>;
}

function fakeXHub(): FakeXHub {
  let last: CreatePaymentInput | undefined;
  const fake: FakeXHub = {
    created: [],
    status: 'pending',
    readFails: 0,
    reads: 0,
    methodsReads: 0,
    sbpLink: null,
    linkFails: 0,
    linkReads: [],
    batches: [],
    async createPayment(input) {
      fake.created.push(input);
      last = input;
      return payment('pending');
    },
    async getPayment() {
      fake.reads++;
      if (fake.readFails > 0) {
        fake.readFails--;
        throw new XHubError({ kind: 'unknown', status: 0, code: 'NETWORK', message: 'down' });
      }
      return payment(fake.status);
    },
    async getSbpLink(id) {
      fake.linkReads.push(id);
      if (fake.linkFails > 0) {
        fake.linkFails--;
        throw new XHubError({ kind: 'unknown', status: 0, code: 'NETWORK', message: 'down' });
      }
      return fake.sbpLink;
    },
    async listPaymentMethods() {
      fake.methodsReads++;
      if (fake.methodsError) throw fake.methodsError;
      if (!fake.methods) throw new XHubError({ kind: 'auth', status: 403, code: 'METHOD_SELECTION_DISABLED', message: 'off' });
      return fake.methods;
    },
    async sendSheetSteps(body) {
      fake.batches.push(body);
      if (fake.stepsError) throw fake.stepsError;
    },
  };
  const payment = (status: string): Payment => ({
    id: 'pay_1',
    status: status as Payment['status'],
    rawStatus: status,
    amount_rub: last!.amountRub,
    external_id: last!.orderId,
    payment_url: 'https://pay.x-hub.online/p/pay_1',
    expires_at: fake.expiresAt,
  });
  return fake;
}

let base: string;
let xhub: FakeXHub;
let dataFile: string;
const servers: Server[] = [];

async function listen(over: Partial<AppDeps> = {}): Promise<string> {
  const handle = createApp({ client: xhub, webhookSecret: SECRET, publicUrl: 'https://game.example', dataFile, ...over });
  const s = createServer((req, res) => void handle(req, res));
  servers.push(s);
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

beforeEach(async () => {
  xhub = fakeXHub();
  dataFile = join(mkdtempSync(join(tmpdir(), 'xhub-example-')), 'data.json');
  // Каждое обращение к часам на 2 секунды позже прежнего: чтения в тестах всегда свежие.
  let tick = 0;
  base = await listen({ now: () => (tick += 2_000) });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => (s.closeAllConnections(), s.close(() => resolve())))));
});

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function player(): Promise<string> {
  const res = await call('POST', '/api/players', undefined, { phone: '+79001234567', email: 'p@example.com' });
  return res.body.token;
}

async function webhook(paymentId = 'pay_1', secret = SECRET) {
  const raw = JSON.stringify({ event: 'payment.status_changed', payment_id: paymentId, status: 'paid' });
  const timestamp = new Date().toISOString();
  const signature = 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  const res = await fetch(`${base}/webhook`, {
    method: 'POST',
    headers: { 'x-webhook-id': 'wh_1', 'x-webhook-timestamp': timestamp, 'x-webhook-signature': signature },
    body: raw,
  });
  return res.status;
}

async function pendingOrder() {
  const token = await player();
  const order = await call('POST', '/api/orders', token, { productId: 'gems_100' });
  await call('POST', `/api/orders/${order.body.orderId}/pay`, token, { method: 'sbp' });
  return { token, orderId: order.body.orderId as string };
}

const gems = async (token: string) => (await call('GET', '/api/me', token)).body.gems;

describe('example backend', () => {
  it('E1: the price comes from the server catalog, not from the game', async () => {
    const token = await player();
    const order = await call('POST', '/api/orders', token, { productId: 'gems_100', amountRub: '1.00' });
    expect(order.body.amountRub).toBe('10.00');
    await call('POST', `/api/orders/${order.body.orderId}/pay`, token, { method: 'sbp', amountRub: '1.00' });
    expect(xhub.created.map((c) => c.amountRub)).toEqual(['10.00']);
  });

  it('sends its own time to pay, so the link is not deferred for a day', async () => {
    await pendingOrder();
    expect(xhub.created[0]!.extra).toEqual({ ttl_minutes: 15 });
  });

  it('a product id that is a prototype key is an unknown product', async () => {
    const token = await player();
    for (const productId of ['constructor', '__proto__', 'toString']) {
      const res = await call('POST', '/api/orders', token, { productId });
      expect(res).toMatchObject({ status: 400, body: { error: 'UNKNOWN_PRODUCT' } });
    }
  });

  it('E2: two webhooks for one payment deliver once', async () => {
    const { token } = await pendingOrder();
    xhub.status = 'paid';
    expect(await webhook()).toBe(200);
    expect(await webhook()).toBe(200);
    expect(await gems(token)).toBe(100);
  });

  it('E3: X-Hub down while the webhook comes in: 503, the redelivery delivers', async () => {
    const { token } = await pendingOrder();
    xhub.status = 'paid';
    xhub.readFails = 1;
    expect(await webhook()).toBe(503);
    expect((await call('GET', '/api/me', token)).body.gems).toBe(100);
    expect(await webhook()).toBe(200);
    expect(await gems(token)).toBe(100);
  });

  it('E3: a webhook with a wrong signature is refused and changes nothing', async () => {
    const { token } = await pendingOrder();
    xhub.status = 'paid';
    expect(await webhook('pay_1', 'not-the-secret')).toBe(401);
    xhub.readFails = 100;
    expect(await gems(token)).toBe(0);
  });

  it('E4: another player cannot see or pay my order', async () => {
    const { orderId } = await pendingOrder();
    const stranger = await player();
    expect((await call('GET', `/api/orders/${orderId}`, stranger)).status).toBe(404);
    expect((await call('POST', `/api/orders/${orderId}/pay`, stranger, { method: 'sbp' })).status).toBe(404);
    expect((await call('GET', `/api/orders/${orderId}`)).status).toBe(401);
  });

  it('E5: an expired order paid later is delivered on the next check', async () => {
    let t = 1_000_000;
    base = await listen({ now: () => t });
    const { token, orderId } = await pendingOrder();
    xhub.status = 'expired';
    expect((await call('GET', `/api/orders/${orderId}`, token)).body.state).toBe('closed');
    xhub.status = 'paid';
    t += 60_000;
    expect(await gems(token)).toBe(100);
    expect((await call('GET', `/api/orders/${orderId}`, token)).body.state).toBe('delivered');
  });

  it('unknown on create keeps the order and repeats the same request', async () => {
    const token = await player();
    const order = await call('POST', '/api/orders', token, { productId: 'gems_550' });
    const create = xhub.createPayment;
    xhub.createPayment = async () => {
      throw new XHubError({ kind: 'unknown', status: 0, code: 'TIMEOUT', message: 'no answer' });
    };
    const first = await call('POST', `/api/orders/${order.body.orderId}/pay`, token, { method: 'card' });
    expect(first).toEqual({ status: 503, body: { error: 'PAYMENT_STATUS_UNKNOWN' } });
    xhub.createPayment = create;
    const second = await call('POST', `/api/orders/${order.body.orderId}/pay`, token, { method: 'sbp' });
    expect(second.body.state).toBe('payment_pending');
    expect(xhub.created.map((c) => [c.orderId, c.method])).toEqual([[order.body.orderId, 'card']]);
  });

  it('a foreign payment (other amount) delivers nothing', async () => {
    const { token } = await pendingOrder();
    xhub.status = 'paid';
    const read = xhub.getPayment;
    xhub.getPayment = async (id) => ({ ...(await read(id)), amount_rub: '1.00' });
    expect(await webhook()).toBe(200);
    expect(await gems(token)).toBe(0);
  });
  it('a request path that is not a URL gets 400 and the process lives on', async () => {
    for (const target of ['//', '///', '//?x', '//[', '//%']) {
      const head = await new Promise<string>((resolve) => {
        const socket = connect(Number(new URL(base).port), '127.0.0.1', () => socket.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
        let out = '';
        socket.on('data', (d) => (out += d)).on('close', () => resolve(out.split('\r\n')[0] ?? ''));
      });
      expect(head).toMatch(/^HTTP\/1\.1 (400|404) /);
    }
    expect((await fetch(`${base}/return`)).status).toBe(200);
  });

  it('a missing static file is 404, not a crash', async () => {
    const gone = new URL('file:///nonexistent/xhub/index.js');
    const url = await listen({ staticFiles: { '/sdk/web.js': ['text/javascript', gone] } });
    const res = await fetch(`${url}/sdk/web.js`);
    expect(res.status).toBe(404);
    expect((await fetch(`${base}/return`)).status).toBe(200);
  });

  it('a body over 16 KB is refused while it is still being sent', async () => {
    const answered = await new Promise<number | string>((resolve) => {
      const req = request(`${base}/api/players`, { method: 'POST', headers: { 'content-type': 'application/json' } });
      req.on('response', (res) => resolve(res.statusCode ?? 0));
      req.on('error', () => resolve('error'));
      req.write(Buffer.alloc(20_000, 97));
      setTimeout(() => resolve('no answer'), 1500);
    });
    expect(answered).toBe(413);
  });

  it('two pays of one order at once make one payment; the second does not close the order', async () => {
    const token = await player();
    const order = await call('POST', '/api/orders', token, { productId: 'gems_100' });
    const create = xhub.createPayment;
    let calls = 0;
    xhub.createPayment = async (input) => {
      calls++;
      if (calls > 1) throw new XHubError({ kind: 'rejected', status: 409, code: 'IDEMPOTENCY_CONFLICT', message: 'busy' });
      await new Promise((r) => setTimeout(r, 300));
      return create(input);
    };
    const path = `/api/orders/${order.body.orderId}/pay`;
    const first = call('POST', path, token, { method: 'sbp' });
    await new Promise((r) => setTimeout(r, 20));
    const second = await call('POST', path, token, { method: 'sbp' });
    expect((await first).body.state).toBe('payment_pending');
    expect(second.status).toBe(200);
    expect((await call('GET', `/api/orders/${order.body.orderId}`, token)).body.state).toBe('payment_pending');
  });

  it('an order closed as failed is not read from X-Hub again', async () => {
    const { token } = await pendingOrder();
    xhub.status = 'failed';
    await gems(token);
    let reads = 0;
    const read = xhub.getPayment;
    xhub.getPayment = async (id) => (reads++, read(id));
    await gems(token);
    await gems(token);
    expect(reads).toBe(0);
  });

  it('an order closed as expired is read only within a day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    base = await listen({ now: Date.now });
    const { token } = await pendingOrder();
    xhub.status = 'expired';
    await gems(token);
    vi.setSystemTime(Date.now() + 60_000);
    let reads = 0;
    const read = xhub.getPayment;
    xhub.getPayment = async (id) => (reads++, read(id));
    await gems(token);
    expect(reads).toBe(1);
    vi.setSystemTime(Date.now() + 25 * 3_600_000);
    await gems(token);
    expect(reads).toBe(1);
  });

  it('open orders are read in parallel, not one after another', async () => {
    const token = await player();
    for (const productId of ['gems_100', 'gems_550', 'gems_1200']) {
      const order = await call('POST', '/api/orders', token, { productId });
      await call('POST', `/api/orders/${order.body.orderId}/pay`, token, { method: 'sbp' });
    }
    const read = xhub.getPayment;
    xhub.getPayment = async (id) => (await new Promise((r) => setTimeout(r, 200)), read(id));
    const started = Date.now();
    await gems(token);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('a product removed from the catalog delivers nothing and keeps the order open for a retry', async () => {
    const token = 'tok';
    const id = '00000000-0000-4000-8000-000000000001';
    writeFileSync(
      dataFile,
      JSON.stringify({
        players: { p1: { id: 'p1', createdAt: '2026-01-01T00:00:00Z', phone: '+79001234567', email: 'p@example.com', gems: 0 } },
        tokens: { [createHash('sha256').update(token).digest('hex')]: 'p1' },
        orders: { [id]: { orderId: id, playerId: 'p1', productId: 'gems_gone', amountRub: '10.00', state: 'payment_pending', paymentId: 'pay_1' } },
      }),
    );
    xhub.getPayment = async () => ({
      id: 'pay_1', status: 'paid', rawStatus: 'paid', amount_rub: '10.00', external_id: id, payment_url: 'https://pay.x-hub.online/p/pay_1',
    });
    base = await listen();
    const url = base;
    const res = await fetch(`${url}/api/orders/${id}`, { headers: { authorization: `Bearer ${token}` } });
    const order = (await res.json()) as { state: string };
    expect(order.state).toBe('payment_pending');
    expect(await webhook()).toBe(503);
  });

  it('a stale paid answer after refunded does not deliver and does not overwrite the refund', async () => {
    const { token, orderId } = await pendingOrder();
    xhub.status = 'paid';
    const read = xhub.getPayment;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    xhub.getPayment = async (id) => {
      const answer = await read(id);
      if (first) {
        first = false;
        await gate;
      }
      return answer;
    };
    const slow = call('GET', `/api/orders/${orderId}`, token);
    await new Promise((r) => setTimeout(r, 50));
    xhub.status = 'refunded';
    expect(await webhook()).toBe(200);
    release();
    await slow;
    expect((await call('GET', `/api/orders/${orderId}`, token)).body.state).toBe('refunded');
    expect(await gems(token)).toBe(0);
  });

  it('a pay that waits behind a failed pay runs its own request instead of inheriting the failure', async () => {
    const token = await player();
    const order = await call('POST', '/api/orders', token, { productId: 'gems_100' });
    const create = xhub.createPayment;
    let calls = 0;
    xhub.createPayment = async (input) => {
      calls++;
      if (calls === 1) {
        await new Promise((r) => setTimeout(r, 150));
        throw new XHubError({ kind: 'unknown', status: 0, code: 'NETWORK', message: 'down' });
      }
      return create(input);
    };
    const path = `/api/orders/${order.body.orderId}/pay`;
    const first = call('POST', path, token, { method: 'sbp' });
    await new Promise((r) => setTimeout(r, 20));
    const second = await call('POST', path, token, { method: 'sbp' });
    expect(await first).toMatchObject({ status: 503, body: { error: 'PAYMENT_STATUS_UNKNOWN' } });
    expect(second).toMatchObject({ status: 200, body: { state: 'payment_pending' } });
    expect(calls).toBe(2);
  });

  it('a pay that arrives while an older one is still queued waits for the whole queue', async () => {
    const token = await player();
    const order = await call('POST', '/api/orders', token, { productId: 'gems_100' });
    let running = 0;
    let most = 0;
    xhub.createPayment = async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 150));
      running--;
      throw new XHubError({ kind: 'unknown', status: 0, code: 'NETWORK', message: 'down' });
    };
    const path = `/api/orders/${order.body.orderId}/pay`;
    const a = call('POST', path, token, { method: 'sbp' });
    await new Promise((r) => setTimeout(r, 20));
    const b = call('POST', path, token, { method: 'sbp' });
    await new Promise((r) => setTimeout(r, 200));
    const c = call('POST', path, token, { method: 'sbp' });
    await Promise.all([a, b, c]);
    expect(most).toBe(1);
  });

  it('a refused payment does not overwrite an order that left `new` meanwhile', async () => {
    const token = 'tok';
    const id = '00000000-0000-4000-8000-000000000002';
    writeFileSync(
      dataFile,
      JSON.stringify({
        players: { p1: { id: 'p1', createdAt: '2026-01-01T00:00:00Z', phone: '+79001234567', email: 'p@example.com', gems: 0 } },
        tokens: { [createHash('sha256').update(token).digest('hex')]: 'p1' },
        orders: { [id]: { orderId: id, playerId: 'p1', productId: 'gems_100', amountRub: '10.00', state: 'new', paymentId: 'pay_1' } },
      }),
    );
    xhub.status = 'paid';
    xhub.getPayment = async () => ({
      id: 'pay_1', status: 'paid', rawStatus: 'paid', amount_rub: '10.00', external_id: id, payment_url: 'https://pay.x-hub.online/p/pay_1',
    });
    xhub.createPayment = async () => {
      await new Promise((r) => setTimeout(r, 150));
      throw new XHubError({ kind: 'rejected', status: 400, code: 'BAD', message: 'no' });
    };
    base = await listen();
    const pay = call('POST', `/api/orders/${id}/pay`, token, { method: 'sbp' });
    await new Promise((r) => setTimeout(r, 30));
    expect(await webhook()).toBe(200);
    expect((await pay).status).toBe(502);
    expect((await call('GET', `/api/orders/${id}`, token)).body.state).toBe('delivered');
  });

  it('a static file that cannot be read for another reason is 500, not 404', async () => {
    const dir = new URL(`file://${mkdtempSync(join(tmpdir(), 'xhub-static-'))}/`);
    const url = await listen({ staticFiles: { '/sdk/web.js': ['text/javascript', dir] } });
    const res = await fetch(`${url}/sdk/web.js`);
    expect(res).toMatchObject({ status: 500 });
    expect(await res.json()).toEqual({ error: 'INTERNAL' });
  });

  it('a refused oversized body: the answer says the connection closes and the server then closes it', async () => {
    const port = Number(new URL(base).port);
    const out = await new Promise<{ head: string; closedByServer: boolean }>((resolve) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write('POST /api/players HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n');
        const chunk = 'a'.repeat(4096);
        socket.write(`${(4096).toString(16)}\r\n${chunk}\r\n`.repeat(6));
      });
      let head = '';
      socket.on('data', (d) => (head += d));
      socket.on('close', () => resolve({ head, closedByServer: true }));
      socket.on('error', () => {});
      setTimeout(() => (socket.destroy(), resolve({ head, closedByServer: false })), 2000);
    });
    expect(out.head).toMatch(/^HTTP\/1\.1 413 /);
    expect(out.head.toLowerCase()).toContain('connection: close');
    expect(out.closedByServer).toBe(true);
  });

  it('a body that declares its size over the limit is refused before any of it arrives', async () => {
    const port = Number(new URL(base).port);
    const head = await new Promise<string>((resolve) => {
      const socket = connect(port, '127.0.0.1', () => socket.write('POST /api/players HTTP/1.1\r\nHost: x\r\nContent-Length: 1000000\r\n\r\n'));
      let out = '';
      socket.on('data', (d) => (out += d));
      socket.on('error', () => {});
      setTimeout(() => (socket.destroy(), resolve(out)), 700);
    });
    expect(head).toMatch(/^HTTP\/1\.1 413 /);
  });

  it('after the limit is passed the request stops being read, drops its listener and is destroyed once the answer is out', async () => {
    const handle = createApp({ client: xhub, webhookSecret: SECRET, publicUrl: 'https://game.example', dataFile });
    const req = Object.assign(new EventEmitter(), { headers: {}, url: '/api/players', method: 'POST', pause: vi.fn(), destroy: vi.fn() });
    const res = Object.assign(new EventEmitter(), { writeHead: vi.fn(() => res), end: vi.fn() });
    const done = handle(req as never, res as never);
    req.emit('data', Buffer.alloc(20_000));
    await done;
    expect(req.pause).toHaveBeenCalledTimes(1);
    expect(req.listenerCount('data')).toBe(0);
    expect(res.writeHead).toHaveBeenCalledWith(413, expect.objectContaining({ connection: 'close' }));
    expect(req.destroy).not.toHaveBeenCalled();
    res.emit('finish');
    expect(req.destroy).toHaveBeenCalledTimes(1);
  });

  it('every order answer carries the server time, so the sheet can count the life of the link on the server clock', async () => {
    const { token, orderId } = await pendingOrder();
    const before = Date.now();
    const order = (await call('GET', `/api/orders/${orderId}`, token)).body;
    expect(Date.parse(order.serverTime)).toBeGreaterThanOrEqual(before - 1);
    expect(Date.parse(order.serverTime)).toBeLessThanOrEqual(Date.now() + 1);
  });

  const create = (token: string, productId = 'gems_100') => call('POST', '/api/orders', token, { productId });
  const sbp = (token: string, orderId: string) => call('POST', `/api/orders/${orderId}/pay`, token, { method: 'sbp' });
  const read = (token: string, orderId: string) => call('GET', `/api/orders/${orderId}`, token);
  const card = (min: string) => ({ method_id: 'm2', payment_method: 'card', min_amount_rub: min, max_amount_rub: '1000000.00' });
  const fast = { method_id: 'm1', payment_method: 'sbp', min_amount_rub: '5.00', max_amount_rub: '1000000.00' };

  it('every purchase is a new order', async () => {
    const { token, orderId } = await pendingOrder();
    const again = await create(token);
    expect(again).toMatchObject({ status: 201, body: { state: 'new' } });
    expect(again.body.orderId).not.toBe(orderId);
    expect(again.body).not.toHaveProperty('paymentUrl');
    await sbp(token, again.body.orderId);
    expect(xhub.created.map((c) => c.orderId)).toEqual([orderId, again.body.orderId]);
  });

  it('both paid orders are delivered once', async () => {
    const payments = new Map<string, Payment>();
    xhub.createPayment = async (input) => {
      const id = `pay_${payments.size + 1}`;
      payments.set(id, { id, status: 'pending', rawStatus: 'pending', amount_rub: input.amountRub, external_id: input.orderId, payment_url: `https://pay.x-hub.online/p/${id}` });
      return payments.get(id)!;
    };
    xhub.getPayment = async (id) => payments.get(id)!;
    const { token } = await pendingOrder();
    await sbp(token, (await create(token)).body.orderId);
    for (const payment of payments.values()) payment.status = 'paid';
    expect([...payments.keys()]).toEqual(['pay_1', 'pay_2']);
    for (const id of ['pay_1', 'pay_2', 'pay_1', 'pay_2']) expect(await webhook(id)).toBe(200);
    expect(await gems(token)).toBe(200);
  });

  it('an SBP order carries the bank link, read from X-Hub once', async () => {
    xhub.sbpLink = 'https://qr.nspk.ru/AS1';
    const token = await player();
    const { orderId } = (await create(token)).body;
    expect((await sbp(token, orderId)).body.sbpLink).toBe('https://qr.nspk.ru/AS1');
    expect((await sbp(token, orderId)).body.sbpLink).toBe('https://qr.nspk.ru/AS1');
    expect((await read(token, orderId)).body.sbpLink).toBe('https://qr.nspk.ru/AS1');
    expect(xhub.linkReads).toEqual(['pay_1']);
  });

  it('the bank link is read again when it was missing', async () => {
    xhub.sbpLink = 'https://qr.nspk.ru/AS1';
    xhub.linkFails = 1;
    const token = await player();
    const { orderId } = (await create(token)).body;
    const first = await sbp(token, orderId);
    expect(first).toMatchObject({ status: 200, body: { state: 'payment_pending', paymentUrl: 'https://pay.x-hub.online/p/pay_1' } });
    expect(first.body).not.toHaveProperty('sbpLink');
    expect((await sbp(token, orderId)).body.sbpLink).toBe('https://qr.nspk.ru/AS1');
    expect(xhub.created).toHaveLength(1);
  });

  it('a card order and a closed order ask for no bank link', async () => {
    const token = await player();
    const byCard = (await create(token)).body.orderId;
    await call('POST', `/api/orders/${byCard}/pay`, token, { method: 'card' });
    expect(xhub.linkReads).toEqual([]);
    const { orderId } = (await create(token)).body;
    await sbp(token, orderId);
    xhub.status = 'failed';
    expect((await sbp(token, orderId)).body.state).toBe('closed');
    expect(xhub.linkReads).toHaveLength(1);
  });

  it('every order answer carries the payment id', async () => {
    const token = await player();
    const created = await create(token);
    expect(created.body).not.toHaveProperty('paymentId');
    const { orderId } = created.body;
    expect((await sbp(token, orderId)).body.paymentId).toBe('pay_1');
    expect((await read(token, orderId)).body.paymentId).toBe('pay_1');
  });

  it('pay on a paid order answers it instead of ORDER_CLOSED', async () => {
    const { token, orderId } = await pendingOrder();
    xhub.status = 'paid';
    expect(await sbp(token, orderId)).toMatchObject({ status: 200, body: { state: 'delivered' } });
    expect(await sbp(token, orderId)).toMatchObject({ status: 200, body: { state: 'delivered' } });
    expect(await gems(token)).toBe(100);
    expect(xhub.created).toHaveLength(1);
  });

  it('pay on an order that X-Hub has closed answers the closed order, the next pay is refused', async () => {
    const { token, orderId } = await pendingOrder();
    xhub.status = 'failed';
    expect(await sbp(token, orderId)).toMatchObject({ status: 200, body: { state: 'closed' } });
    expect(await sbp(token, orderId)).toMatchObject({ status: 409, body: { error: 'ORDER_CLOSED' } });
    expect(xhub.created).toHaveLength(1);
  });

  it('polling one order does not read X-Hub on every request', async () => {
    let t = 1_000_000;
    base = await listen({ now: () => t });
    const { token, orderId } = await pendingOrder();
    for (let i = 0; i < 10; i++) expect((await read(token, orderId)).body.state).toBe('payment_pending');
    expect(xhub.reads).toBe(1);
    t += 2_000;
    await read(token, orderId);
    expect(xhub.reads).toBe(2);
  });

  it('an expired order is read once a minute and leaves the reads to the live one; a webhook delivers it at once', async () => {
    let t = 1_000_000;
    base = await listen({ now: () => t });
    const { token } = await pendingOrder();
    xhub.status = 'expired';
    await gems(token);
    const before = xhub.reads;
    for (let i = 0; i < 19; i++) {
      t += 3_000;
      await gems(token);
    }
    expect(xhub.reads - before).toBe(0);
    t += 3_000;
    await gems(token);
    expect(xhub.reads - before).toBe(1);
    xhub.status = 'paid';
    expect(await gems(token)).toBe(0);
    expect(await webhook()).toBe(200);
    expect(await gems(token)).toBe(100);
  });

  it('near the limit of X-Hub the reads get rarer, then stop; a webhook still reads', async () => {
    let t = 1_000_000;
    base = await listen({ now: () => t });
    const { token, orderId } = await pendingOrder();
    const readAt = async (ms: number) => {
      const before = xhub.reads;
      t = ms;
      await read(token, orderId);
      return xhub.reads - before;
    };
    for (let i = 0; i < 40; i++) await webhook();
    expect(xhub.reads).toBe(40);
    expect(await readAt(1_002_000)).toBe(0);
    expect(await readAt(1_010_000)).toBe(1);
    for (let i = 0; i < 14; i++) await webhook();
    expect(xhub.reads).toBe(55);
    expect(await readAt(1_030_000)).toBe(0);
    expect(await webhook()).toBe(200);
    expect(xhub.reads).toBe(56);
    expect(await readAt(1_071_000)).toBe(1);
  });

  it('a read that failed is not kept', async () => {
    base = await listen({ now: () => 1_000_000 });
    const { token, orderId } = await pendingOrder();
    xhub.readFails = 1;
    await read(token, orderId);
    xhub.status = 'paid';
    expect((await read(token, orderId)).body.state).toBe('delivered');
    expect(xhub.reads).toBe(2);
  });

  it('methods of an order come from X-Hub in its order', async () => {
    xhub.methods = [card('5.00'), fast, { ...fast, method_id: 'm3', payment_method: 'recurring' }, { ...fast, method_id: 'm4' }];
    const token = await player();
    const order = await create(token);
    expect(order.body.methods).toEqual(['card', 'sbp']);
    expect((await sbp(token, order.body.orderId)).body.methods).toEqual(['card', 'sbp']);
    expect((await read(token, order.body.orderId)).body.methods).toEqual(['card', 'sbp']);
    expect((await create(token)).body.methods).toEqual(['card', 'sbp']);
  });

  it('an account without method selection gets an order without methods', async () => {
    const token = await player();
    const order = await create(token);
    expect(order.status).toBe(201);
    expect(order.body).not.toHaveProperty('methods');
    expect((await create(token, 'gems_550')).body).not.toHaveProperty('methods');
    expect(xhub.methodsReads).toBe(1);
  });

  it('a method whose limits exclude the amount is not offered', async () => {
    xhub.methods = [fast, card('100.00')];
    const token = await player();
    expect((await create(token)).body.methods).toEqual(['sbp']);
    expect((await create(token, 'gems_1200')).body.methods).toEqual(['sbp', 'card']);
  });

  it('the list of methods is read once in 5 minutes, and a failed refresh keeps the last one', async () => {
    let t = 1_000_000;
    base = await listen({ now: () => t });
    xhub.methods = [fast];
    const token = await player();
    expect((await create(token)).body.methods).toEqual(['sbp']);
    t += 5 * 60_000 - 1;
    xhub.methods = [card('5.00')];
    expect((await create(token)).body.methods).toEqual(['sbp']);
    expect(xhub.methodsReads).toBe(1);
    t += 1;
    expect((await create(token)).body.methods).toEqual(['card']);
    expect(xhub.methodsReads).toBe(2);
    t += 5 * 60_000;
    xhub.methodsError = new XHubError({ kind: 'unknown', status: 0, code: 'NETWORK', message: 'down' });
    expect(await create(token)).toMatchObject({ status: 201, body: { methods: ['card'] } });
  });

  it('no methods and no cache answers 503', async () => {
    xhub.methodsError = new XHubError({ kind: 'unknown', status: 0, code: 'NETWORK', message: 'down' });
    const token = await player();
    expect(await create(token)).toEqual({ status: 503, body: { error: 'PAYMENT_METHODS_UNAVAILABLE' } });
    expect(xhub.created).toEqual([]);
    expect(JSON.parse(readFileSync(dataFile, 'utf8')).orders).toEqual({});
  });

  it('/return is a page that opens the game', async () => {
    const res = await fetch(`${base}/return`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('scheme=xhub-game;package=');
  });

  it.each([
    ['Android', 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0', 5, 'intent://return#Intent;scheme=xhub-game;package=online.xhub.sdk.demo;end'],
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', 5, 'xhub-game://return'],
    ['iPad that names itself a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5, 'xhub-game://return'],
    ['computer', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 0, null],
  ])('/return sends the player back to the game: %s', async (_name, userAgent, maxTouchPoints, expected) => {
    const page = await (await fetch(`${base}/return`)).text();
    const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1]!;
    const link = { href: /id="go" href="([^"]+)"/.exec(page)![1]!, className: '' };
    const location = { href: '' };
    new Function('document', 'navigator', 'location', script)({ getElementById: () => link }, { userAgent, maxTouchPoints }, location);
    expect(location.href).toBe(expected ?? '');
    expect(link.className !== '').toBe(expected !== null);
  });
});

describe('steps of the sheet', () => {
  const ATTEMPT = '3f2b8c1e-5d47-4a90-8e6b-0c9d7a1f2e34';
  const step = (type: string, more: object = {}) => ({ type, productId: 'gems_100', attemptId: ATTEMPT, at: Date.now(), ...more });
  const send = (token: string | undefined, steps: unknown, more: object = {}) => call('POST', '/api/steps', token, { sentAt: Date.now(), steps, ...more });
  const batches = (count: number) => vi.waitFor(() => expect(xhub.batches).toHaveLength(count), { timeout: 3_000 });
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 1_200));

  beforeEach(async () => {
    base = await listen({ now: Date.now });
  });

  it('steps of two players reach X-Hub as one batch a second later', async () => {
    const { token, orderId } = await pendingOrder();
    const other = await player();
    expect(await send(token, [step('sheet_opened'), step('order_shown', { orderId })])).toEqual({ status: 204, body: null });
    expect((await send(other, [step('sheet_opened')])).status).toBe(204);
    expect(xhub.batches).toEqual([]);
    await batches(1);
    await quiet();
    expect(xhub.batches).toHaveLength(1);
    expect(xhub.batches[0]!.steps.map((s) => [s.type, s.orderId])).toEqual([['sheet_opened', undefined], ['order_shown', orderId], ['sheet_opened', undefined]]);
  });

  it('the next second takes the next batch', async () => {
    const token = await player();
    await send(token, [step('sheet_opened')]);
    await batches(1);
    await send(token, [step('closed', { screen: 'pick' })]);
    await batches(2);
    expect(xhub.batches[1]!.steps.map((s) => s.type)).toEqual(['closed']);
  });

  it('a hundred steps do not wait for the second', async () => {
    const token = await player();
    const fifty = Array.from({ length: 50 }, () => step('sheet_opened'));
    await send(token, fifty.slice(0, 40));
    await send(token, fifty);
    expect(xhub.batches).toEqual([]);
    await send(token, fifty);
    expect(xhub.batches.map((b) => b.steps.length)).toEqual([100]);
    await batches(2);
    expect(xhub.batches[1]!.steps).toHaveLength(40);
  });

  it('phones with different clocks share a batch, X-Hub gets the moments of the server clock', async () => {
    const calls: { url: string; body: { steps: { at: string }[] } }[] = [];
    const api = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (d) => chunks.push(d)).on('end', () => {
        calls.push({ url: req.url!, body: JSON.parse(Buffer.concat(chunks).toString()) });
        res.writeHead(202, { 'content-type': 'application/json' }).end('{"accepted":2}');
      });
    });
    servers.push(api);
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    const client = createXHubClient({ apiKey: 'k', apiSecret: 's', baseUrls: [`http://127.0.0.1:${(api.address() as AddressInfo).port}/api/v1`] });
    base = await listen({ now: Date.now, client });
    const token = await player();
    const now = Date.now();
    for (const skew of [86_400_000, -3_600_000]) {
      expect((await call('POST', '/api/steps', token, { sentAt: now + skew, steps: [step('sheet_opened', { at: now + skew - 10_000 })] })).status).toBe(204);
    }
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 3_000 });
    expect(calls[0]!.url).toBe('/api/v1/analytics/sheet-steps');
    expect(calls[0]!.body.steps).toHaveLength(2);
    for (const { at } of calls[0]!.body.steps) expect(Math.abs(Date.parse(at) - (now - 10_000))).toBeLessThan(1_000);
  });

  it('an order of another player or an unknown one refuses the whole request', async () => {
    const { orderId } = await pendingOrder();
    const stranger = await player();
    for (const id of [orderId, '00000000-0000-4000-8000-000000000000', '__proto__']) {
      expect(await send(stranger, [step('sheet_opened'), step('closed', { screen: 'pick', orderId: id })])).toMatchObject({ status: 404, body: { error: 'ORDER_NOT_FOUND' } });
    }
    await quiet();
    expect(xhub.batches).toEqual([]);
  });

  it('without the pass of a player nothing is taken', async () => {
    expect((await send(undefined, [step('sheet_opened')])).status).toBe(401);
    expect((await send('foreign', [step('sheet_opened')])).status).toBe(401);
    await quiet();
    expect(xhub.batches).toEqual([]);
  });

  it('a bad form is 400: one wrong step would make X-Hub refuse the batch of everyone', async () => {
    const { token, orderId } = await pendingOrder();
    const good = step('sheet_opened');
    const bad: unknown[] = [
      undefined, {}, [], Array.from({ length: 51 }, () => good),
      [good, null], [good, 'x'], [step('jumped')], [step('constructor')], [{ ...good, type: ['paid'] }],
      [{ ...good, attemptId: undefined }], [{ ...good, attemptId: 'attempt-1' }],
      [{ ...good, productId: '' }], [{ ...good, productId: 'gems_gone' }],
      [{ ...good, at: 'yesterday' }], [{ ...good, at: undefined }],
      [step('method_chosen')], [step('method_chosen', { method: 'cash' })],
      [step('pay_started', { method: 'sbp' })], [step('link_opened', { orderId })],
      [step('returned')], [step('returned', { orderId: 5 })],
      [step('closed')], [step('closed', { screen: 'moon' })],
    ];
    for (const steps of bad) expect(await send(token, steps), JSON.stringify(steps)).toEqual({ status: 400, body: { error: 'BAD_STEPS' } });
    expect((await send(token, [good], { sentAt: 'now' })).status).toBe(400);
    await quiet();
    expect(xhub.batches).toEqual([]);
  });

  it('X-Hub refusing the steps is a line in the log: the batch is dropped, the server goes on', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    xhub.stepsError = new XHubError({ kind: 'unknown', status: 429, code: 'RATE_LIMITED', message: 'slow down' });
    const { token, orderId } = await pendingOrder();
    expect((await send(token, [step('sheet_opened')])).status).toBe(204);
    await batches(1);
    await vi.waitFor(() => expect(warned).toHaveBeenCalledWith('sheet steps are not sent: RATE_LIMITED'));
    await quiet();
    expect(xhub.batches).toHaveLength(1);
    expect((await call('GET', `/api/orders/${orderId}`, token)).status).toBe(200);
  });
});
