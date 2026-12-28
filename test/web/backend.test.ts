import { afterEach, describe, expect, it, vi } from 'vitest';
import { bridgeGameBackend, httpGameBackend } from '../../src/web/backend.js';
import { BackendError, type SheetEvent } from '../../src/web/types.js';

const ORDER = { orderId: 'ord/1', productId: 'gems_100', amountRub: '170.00', state: 'new' };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('httpGameBackend', () => {
  it('speaks the protocol: paths, bearer token, no amount in the body', async () => {
    const seen: { url: string; method: string; auth: string | null; body: unknown }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      seen.push({
        url,
        method: init.method ?? 'GET',
        auth: new Headers(init.headers).get('authorization'),
        body: init.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify(ORDER), { status: 200 });
    });
    const backend = httpGameBackend({ baseUrl: 'https://game.example/api/', getToken: async () => 'tok' });
    await backend.createOrder('gems_100');
    await backend.pay('ord/1', 'card');
    await backend.getOrder('ord/1');
    expect(seen).toEqual([
      { url: 'https://game.example/api/orders', method: 'POST', auth: 'Bearer tok', body: { productId: 'gems_100' } },
      { url: 'https://game.example/api/orders/ord%2F1/pay', method: 'POST', auth: 'Bearer tok', body: { method: 'card' } },
      { url: 'https://game.example/api/orders/ord%2F1', method: 'GET', auth: 'Bearer tok', body: null },
    ]);
  });

  it('methods keep only sbp and card in server order', async () => {
    const order = { ...ORDER, methods: ['recurring', 'card', 'sberpay', 'sbp', 'card'] };
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(order), { status: 200 }));
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => 'tok' });
    expect((await backend.createOrder('p')).methods).toEqual(['card', 'sbp']);
  });

  it('tells an order the player does not have from a lost connection', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":"ORDER_NOT_FOUND"}', { status: 404 }));
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => 'tok' });
    await expect(backend.getOrder('o')).rejects.toMatchObject({ code: 'ORDER_CLOSED' });
    await expect(backend.createOrder('p')).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('a hanging getToken ends with NETWORK after the same timeout as the request', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => new Promise<string>(() => {}) });
    const outcome = backend.createOrder('p').then(
      () => 'resolved',
      (e: BackendError) => e.code,
    );
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await outcome).toBe('NETWORK');
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('a fetch that never answers ends with NETWORK at the deadline', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => 'tok' });
    const outcome = backend.getOrder('o').then(() => 'resolved', (e: BackendError) => e.code);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await outcome).toBe('NETWORK');
    vi.useRealTimers();
  });

  it('a body that stops after the headers ends with NETWORK at the deadline', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => Promise.resolve({
      ok: true,
      status: 200,
      json: () => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    }));
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => 'tok' });
    const outcome = backend.getOrder('o').then(() => 'resolved', (e: BackendError) => e.code);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await outcome).toBe('NETWORK');
    vi.useRealTimers();
  });

  it('leaves no timer behind after a finished call', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(ORDER), { status: 200 }));
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => 'tok' });
    await backend.createOrder('p');
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('maps failures to BackendError codes', async () => {
    const backend = httpGameBackend({ baseUrl: 'https://game.example', getToken: () => 'tok' });
    const answer = (status: number, body: unknown) =>
      vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }));
    const code = async () => backend.createOrder('x').catch((e: BackendError) => e.code);

    answer(409, { error: 'ALREADY_OWNED', message: 'owned' });
    expect(await code()).toBe('ALREADY_OWNED');
    answer(401, { error: 'WHATEVER' });
    expect(await code()).toBe('UNAUTHORIZED');
    answer(500, { error: 'SOMETHING_NEW' });
    expect(await code()).toBe('NETWORK');
    answer(200, { orderId: 'x' });
    expect(await code()).toBe('NETWORK');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    expect(await code()).toBe('NETWORK');
  });
});

describe('steps of the sheet', () => {
  type Answer = number | 'lost' | Promise<Response>;
  const step = (type: SheetEvent['type'], over: Partial<SheetEvent> = {}): SheetEvent => ({ type, productId: 'gems_100', attemptId: 'attempt-1', at: 1_000, ...over });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  function server(...answers: Answer[]) {
    const seen: { url: string; init: RequestInit; types: string[]; body: { sentAt: number; steps: SheetEvent[] } }[] = [];
    const orders: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (!url.endsWith('/steps')) {
        orders.push(url);
        return new Response(JSON.stringify(ORDER), { status: 200 });
      }
      const body = JSON.parse(String(init.body));
      seen.push({ url, init, body, types: body.steps.map((s: SheetEvent) => s.type) });
      const answer = answers.shift() ?? 204;
      if (answer === 'lost') throw new TypeError('offline');
      return typeof answer === 'number' ? new Response(null, { status: answer }) : answer;
    });
    const backend = httpGameBackend({ baseUrl: 'https://g.test/api/', getToken: async () => 'tok' });
    return { backend, seen, orders };
  }

  it('go to /steps with the pass of the player and the clock of the device', async () => {
    const { backend, seen } = server();
    const before = Date.now();
    backend.steps!(step('sheet_opened'));
    await settle();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('https://g.test/api/steps');
    expect(seen[0]!.init).toMatchObject({ method: 'POST', keepalive: true, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' } });
    expect(seen[0]!.body.steps).toEqual([step('sheet_opened')]);
    expect(seen[0]!.body.sentAt).toBeGreaterThanOrEqual(before);
    expect(seen[0]!.body.sentAt).toBeLessThanOrEqual(Date.now());
  });

  it('sentAt is the moment of sending, not of waiting for the pass', async () => {
    vi.useFakeTimers();
    const sent: number[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).sentAt);
      return new Response(null, { status: 204 });
    });
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => new Promise((resolve) => setTimeout(() => resolve('tok'), 3_000)) });
    const asked = Date.now();
    backend.steps!(step('sheet_opened'));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).toEqual([asked + 3_000]);
    vi.useRealTimers();
  });

  it.each<Answer>(['lost', 429, 500, 503])('a step that was not taken (%s) goes with the next one, in order', async (answer) => {
    const { backend, seen } = server(answer);
    backend.steps!(step('sheet_opened'));
    await settle();
    expect(seen, 'no retry without a new step').toHaveLength(1);
    backend.steps!(step('order_shown'));
    await settle();
    expect(seen.map((s) => s.types)).toEqual([['sheet_opened'], ['sheet_opened', 'order_shown']]);
    backend.steps!(step('closed'));
    await settle();
    expect(seen[2]!.types).toEqual(['closed']);
  });

  it.each([400, 401, 404])('an old or refusing server (%s) drops them', async (status) => {
    const { backend, seen } = server(status, status);
    backend.steps!(step('sheet_opened'));
    await settle();
    backend.steps!(step('order_shown'));
    await settle();
    expect(seen.map((s) => s.types)).toEqual([['sheet_opened'], ['order_shown']]);
    expect(await backend.createOrder('gems_100')).toEqual(ORDER);
  });

  it('steps made while a request hangs go together after it, and orders do not wait', async () => {
    let answer!: (res: Response) => void;
    const { backend, seen, orders } = server(new Promise<Response>((resolve) => (answer = resolve)));
    backend.steps!(step('sheet_opened'));
    await settle();
    backend.steps!(step('order_shown'));
    backend.steps!(step('pay_started'));
    expect(await backend.pay('ord_1', 'sbp')).toEqual(ORDER);
    expect(orders).toHaveLength(1);
    expect(seen).toHaveLength(1);
    answer(new Response(null, { status: 204 }));
    await settle();
    expect(seen.map((s) => s.types)).toEqual([['sheet_opened'], ['order_shown', 'pay_started']]);
  });

  it('a request that never answers is given up and its steps are kept', async () => {
    vi.useFakeTimers();
    const bodies: string[][] = [];
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      bodies.push(JSON.parse(String(init.body)).steps.map((s: SheetEvent) => s.type));
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const backend = httpGameBackend({ baseUrl: 'https://g.test', getToken: () => 'tok' });
    backend.steps!(step('sheet_opened'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(bodies).toEqual([['sheet_opened']]);
    backend.steps!(step('order_shown'));
    await vi.advanceTimersByTimeAsync(0);
    expect(bodies[1]).toEqual(['sheet_opened', 'order_shown']);
    vi.useRealTimers();
  });

  it('paid is never sent', async () => {
    const { backend, seen } = server();
    backend.steps!(step('paid'));
    await settle();
    expect(seen).toEqual([]);
  });

  it('at most 50 steps go at once, the rest right after them', async () => {
    let answer!: (res: Response) => void;
    const { backend, seen } = server(new Promise<Response>((resolve) => (answer = resolve)));
    backend.steps!(step('sheet_opened'));
    await settle();
    for (let i = 0; i < 59; i++) backend.steps!(step('method_chosen', { at: i }));
    answer(new Response(null, { status: 500 }));
    await settle();
    expect(seen.map((s) => s.types.length)).toEqual([1, 50, 10]);
    expect(seen.slice(1).flatMap((s) => s.body.steps).slice(1).map((s) => s.at)).toEqual(Array.from({ length: 59 }, (_, i) => i));
  });

  it('steps of two purchases never share a request: a refusal of one does not take the other', async () => {
    const { backend, seen } = server('lost', 404);
    backend.steps!(step('closed'));
    await settle();
    backend.steps!(step('sheet_opened', { attemptId: 'attempt-2' }));
    await settle();
    expect(seen.map((s) => s.body.steps.map((one) => one.attemptId))).toEqual([['attempt-1'], ['attempt-1'], ['attempt-2']]);
  });
});

describe('bridgeGameBackend', () => {
  it('leaves the steps to the engine', () => {
    expect(bridgeGameBackend().steps).toBeUndefined();
  });

  it('sends requests through XHubHost and resolves by reply id', async () => {
    const posted: { id: number; action: string; body: unknown }[] = [];
    const win: Partial<Window> = {
      XHubHost: {
        post(json: string) {
          const msg = JSON.parse(json);
          posted.push(msg);
          const reply = msg.action === 'get' ? { v: 1, type: 'reply', id: msg.id, ok: false, body: { error: 'ORDER_CLOSED' } } : { v: 1, type: 'reply', id: msg.id, ok: true, body: ORDER };
          queueMicrotask(() => win.XHubSheet?.deliver(reply as never));
        },
      },
    };
    vi.stubGlobal('window', win);
    const backend = bridgeGameBackend();
    expect(await backend.createOrder('gems_100')).toEqual(ORDER);
    await backend.pay('ord/1', 'sbp');
    await expect(backend.getOrder('ord/1')).rejects.toMatchObject({ code: 'ORDER_CLOSED' });
    expect(posted.map((m) => [m.action, m.body])).toEqual([
      ['create', { productId: 'gems_100' }],
      ['pay', { orderId: 'ord/1', method: 'sbp' }],
      ['get', { orderId: 'ord/1' }],
    ]);
    expect(posted.every((m) => (m as unknown as { v: number }).v === 1)).toBe(true);
  });

  it('a missing reply becomes NETWORK after the timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { XHubHost: { post() {} } });
    const pending = bridgeGameBackend().getOrder('ord/1').catch((e: BackendError) => e.code);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toBe('NETWORK');
    vi.useRealTimers();
  });

  it('a reply with status 401 or 403 is UNAUTHORIZED whatever the body says; other statuses follow the body', async () => {
    const answers: { status?: number; body: unknown }[] = [
      { status: 401, body: { error: 'WHATEVER' } },
      { status: 403, body: null },
      { status: 409, body: { error: 'ALREADY_OWNED' } },
      { status: 500, body: '<html>' },
      { body: { error: 'ALREADY_OWNED' } },
    ];
    let next = 0;
    const win: Partial<Window> = {
      XHubHost: {
        post(json: string) {
          const msg = JSON.parse(json);
          const { status, body } = answers[next++]!;
          queueMicrotask(() => win.XHubSheet?.deliver({ v: 1, type: 'reply', id: msg.id, ok: false, status, body } as never));
        },
      },
    };
    vi.stubGlobal('window', win);
    const backend = bridgeGameBackend();
    const codes: string[] = [];
    for (let i = 0; i < answers.length; i++) codes.push(await backend.getOrder('o').then(() => 'ok', (e: BackendError) => e.code));
    expect(codes).toEqual(['UNAUTHORIZED', 'UNAUTHORIZED', 'ALREADY_OWNED', 'NETWORK', 'ALREADY_OWNED']);
  });
});
