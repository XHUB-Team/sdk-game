import { bridgeRequest } from './bridge.js';
import {
  BACKEND_ERROR_CODES,
  BackendError,
  type GameBackend,
  type OrderView,
  type PayMethod,
  type SheetEvent,
} from './types.js';

const TIMEOUT_MS = 20_000;
const STEPS_AT_ONCE = 50;
const STATES = ['new', 'payment_pending', 'paid', 'delivered', 'closed', 'refunded'];

function toOrder(body: unknown): OrderView {
  const o = body as Partial<OrderView> | null;
  const ok =
    typeof o?.orderId === 'string' &&
    typeof o.productId === 'string' &&
    typeof o.amountRub === 'string' &&
    typeof o.state === 'string' &&
    STATES.includes(o.state);
  if (!ok) throw new BackendError('NETWORK', 'unexpected order shape from the game backend');
  const order = o as OrderView;
  if (order.methods === undefined) return order;
  const known = Array.isArray(order.methods) ? order.methods.filter((m) => m === 'sbp' || m === 'card') : [];
  return { ...order, methods: [...new Set(known)] };
}

function toError(body: unknown, status: number | undefined, reading: boolean): BackendError {
  if (status === 401 || status === 403) return new BackendError('UNAUTHORIZED');
  const e = body as { error?: unknown; message?: unknown } | null;
  const missing = reading && status === 404 ? 'ORDER_CLOSED' : 'NETWORK';
  const code = BACKEND_ERROR_CODES.find((c) => c === e?.error) ?? missing;
  return new BackendError(code, typeof e?.message === 'string' ? e.message : code);
}

function until<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
    promise.then(resolve, reject);
  });
}

export interface HttpGameBackendOptions {
  baseUrl: string;
  getToken: () => string | Promise<string>;
}

export function httpGameBackend({ baseUrl, getToken }: HttpGameBackendOptions): GameBackend {
  const root = baseUrl.replace(/\/+$/, '');

  let unsent: SheetEvent[] = [];
  let fresh = false;
  let sending = false;

  async function request(path: string, init: RequestInit, body?: () => object): Promise<{ res: Response; parsed: unknown }> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const token = await until(Promise.resolve().then(getToken), abort.signal);
      const headers: Record<string, string> = { authorization: `Bearer ${token}` };
      if (body) headers['content-type'] = 'application/json';
      const res = await fetch(`${root}${path}`, {
        ...init,
        headers,
        body: body && JSON.stringify(body()),
        signal: abort.signal,
      });
      return { res, parsed: await res.json().catch(() => null) };
    } catch {
      throw new BackendError('NETWORK');
    } finally {
      clearTimeout(timer);
    }
  }

  async function call(method: 'GET' | 'POST', path: string, body?: Record<string, string>): Promise<OrderView> {
    const { res, parsed } = await request(path, { method }, body && (() => body));
    if (!res.ok) throw toError(parsed, res.status, method === 'GET');
    return toOrder(parsed);
  }

  async function sendSteps(): Promise<void> {
    sending = true;
    while (fresh) {
      fresh = false;
      const batch = unsent.filter((e) => e.attemptId === unsent[0]?.attemptId).slice(0, STEPS_AT_ONCE);
      const status = await request('/steps', { method: 'POST', keepalive: true }, () => ({ sentAt: Date.now(), steps: batch })).then(
        ({ res }) => res.status,
        () => 0,
      );
      if (status === 0 || status === 429 || status >= 500) continue;
      unsent = unsent.filter((e) => !batch.includes(e));
      if (unsent.length > 0) fresh = true;
    }
    sending = false;
  }

  return {
    createOrder: (productId) => call('POST', '/orders', { productId }),
    pay: (orderId, method: PayMethod) => call('POST', `/orders/${encodeURIComponent(orderId)}/pay`, { method }),
    getOrder: (orderId) => call('GET', `/orders/${encodeURIComponent(orderId)}`),
    steps(event) {
      if (event.type === 'paid') return;
      unsent.push(event);
      fresh = true;
      if (!sending) void sendSteps();
    },
  };
}

export function bridgeGameBackend(): GameBackend {
  async function call(action: 'create' | 'pay' | 'get', body: Record<string, string>): Promise<OrderView> {
    const reply = await bridgeRequest(action, body, TIMEOUT_MS);
    if (!reply) throw new BackendError('NETWORK');
    if (!reply.ok) throw toError(reply.body, reply.status, action === 'get');
    return toOrder(reply.body);
  }

  return {
    createOrder: (productId) => call('create', { productId }),
    pay: (orderId, method) => call('pay', { orderId, method }),
    getOrder: (orderId) => call('get', { orderId }),
  };
}
