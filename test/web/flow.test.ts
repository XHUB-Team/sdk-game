import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startFlow, type FlowDeps, type PayTab } from '../../src/web/flow.js';
import { BackendError, type Bank, type GameBackend, type OrderView } from '../../src/web/types.js';
import { isAllowedPaymentUrl } from '../../src/web/urls.js';

const ORDER: OrderView = { orderId: 'ord_1', productId: 'gems_100', amountRub: '170.00', state: 'new' };
const PAY_URL = 'https://pay.x-hub.online/p/pay_1';
const SBP_LINK = 'https://qr.nspk.ru/AS1?type=02&sum=17000&cur=RUB';
const SBER: Bank = { id: 'b001', name: 'Сбербанк', short: 'Сбер', schema: 'bank100000000111', logo: null };
const TBANK: Bank = { id: 'b002', name: 'Т-Банк', short: 'Т-Банк', schema: 'bank100000000004', logo: null };
const inBank = (bank: Bank): string => `${bank.schema}://qr.nspk.ru/AS1?type=02&sum=17000&cur=RUB`;

function setup(
  over: { pay?: Partial<OrderView> | Error; tab?: boolean; create?: Error; created?: Partial<OrderView>; polled?: Partial<OrderView>; payGate?: Promise<void>; skewMs?: number; getGate?: (call: number) => Promise<void> | undefined; payLater?: Partial<OrderView>; orderId?: string; attemptId?: string; createFails?: number; createdLater?: Partial<OrderView>; banks?: boolean; lastBank?: Bank } = {},
) {
  const calls = { get: 0, created: 0, paid_calls: 0, opened: [] as string[], tabClosed: 0, paid: [] as string[], events: [] as object[] };
  let state: OrderView['state'] = 'payment_pending';
  const own: Record<string, OrderView['state']> = {};
  const backend: GameBackend = {
    createOrder: vi.fn(async () => {
      if (over.create) throw over.create;
      if (over.createFails) {
        over.createFails--;
        throw new BackendError('NETWORK');
      }
      const again = calls.created++ > 0 && over.createdLater;
      return { ...ORDER, orderId: `ord_${calls.created}`, ...(again || over.created) };
    }),
    pay: vi.fn(async (orderId: string) => {
      await over.payGate;
      if (over.pay instanceof Error) throw over.pay;
      const again = calls.paid_calls++ > 0 && over.payLater;
      return { ...ORDER, orderId, state: 'payment_pending' as const, paymentUrl: PAY_URL, ...(again || over.pay) };
    }),
    getOrder: vi.fn(async (orderId: string) => {
      calls.get++;
      await over.getGate?.(calls.get);
      return { ...ORDER, orderId, state: own[orderId] ?? state, ...over.polled };
    }),
  };
  let visible = true;
  let bank = over.lastBank ?? null;
  const tab: PayTab = { go: (url) => calls.opened.push(url), close: () => calls.tabClosed++ };
  const deps: FlowDeps = {
    backend,
    productId: 'gems_100',
    orderId: over.orderId,
    attemptId: over.attemptId,
    banks: over.banks ? { last: () => bank, remember: (next) => (bank = next) } : undefined,
    isAllowedUrl: (url) => isAllowedPaymentUrl(url),
    openTab: () => (over.tab === false ? null : tab),
    openUrl: (url) => calls.opened.push(url),
    onPaid: (id) => calls.paid.push(id),
    event: (type, order, details) => calls.events.push({ type, orderId: order?.orderId, ...details }),
    render: () => {},
    now: () => Date.now() + (over.skewMs ?? 0),
    isVisible: () => visible,
  };
  const flow = startFlow(deps);
  return {
    flow,
    backend,
    calls,
    lastBank: () => bank,
    setState: (s: OrderView['state'], orderId?: string) => (orderId ? (own[orderId] = s) : (state = s)),
    setVisible: (v: boolean) => (visible = v),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('flow', () => {
  it('shows the amount from the order and never sends one', async () => {
    const { flow, backend } = setup();
    expect(flow.view.busy).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.amountRub).toBe('170.00');
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'sbp');
    expect(backend.createOrder).toHaveBeenCalledWith('gems_100');
  });

  it('opens the payment page in the tab and polls until paid', async () => {
    const { flow, calls, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.opened).toEqual([PAY_URL]);
    expect(flow.view.screen).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls.get).toBe(1);
    setState('paid');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('success');
    expect(calls.paid).toEqual(['ord_1']);
    expect(flow.stop()).toEqual({ status: 'paid', orderId: 'ord_1' });
  });

  it('polls every 2 s for the first 2 min, then every 5 s', async () => {
    const { flow, calls } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls.get).toBe(60);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls.get).toBeLessThanOrEqual(63);
    expect(calls.get).toBeGreaterThanOrEqual(62);
  });

  it('stops at expiresAt plus 60 s and answers pending', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const { flow, calls } = setup({ pay: { expiresAt } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(11 * 60_000 - 5_000);
    expect(flow.view.screen).toBe('waiting');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(flow.view.screen).toBe('timeout');
    const polls = calls.get;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.get).toBe(polls);
    expect(flow.stop()).toEqual({ status: 'pending', orderId: 'ord_1' });
  });

  it('without expiresAt stops after 16 min', async () => {
    const { flow } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(16 * 60_000 - 5_000);
    expect(flow.view.screen).toBe('waiting');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(flow.view.screen).toBe('timeout');
  });

  it('does not poll while hidden and polls at once when visible again', async () => {
    const { flow, calls, setVisible } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setVisible(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.get).toBe(0);
    setVisible(true);
    flow.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.get).toBe(1);
  });

  it('closed order ends with closed', async () => {
    const { flow, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('closed');
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_1' });
  });

  it('a payment URL on a foreign host is never opened: failed BAD_PAYMENT_URL', async () => {
    const { flow, calls } = setup({ pay: { paymentUrl: 'https://evil.example/p' } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.opened).toEqual([]);
    expect(calls.tabClosed).toBe(1);
    expect(flow.view.screen).toBe('unavailable');
    flow.reopen();
    expect(calls.opened).toEqual([]);
    expect(flow.stop()).toEqual({ status: 'failed', orderId: 'ord_1', reason: 'BAD_PAYMENT_URL' });
  });

  it('a blocked tab shows the blocked screen; reopen opens the page and waits', async () => {
    const { flow, calls } = setup({ tab: false });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('blocked');
    flow.reopen();
    expect(calls.opened).toEqual([PAY_URL]);
    expect(flow.view.screen).toBe('waiting');
  });

  it('backend refusal ends with failed and the code', async () => {
    const { flow } = setup({ create: new BackendError('ALREADY_OWNED') });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('unavailable');
    expect(flow.stop()).toEqual({ status: 'failed', reason: 'ALREADY_OWNED' });
  });

  it('network failure on pay closes the tab, retry pays again', async () => {
    const { flow, calls, backend } = setup({ pay: new BackendError('NETWORK') });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('offline');
    expect(calls.tabClosed).toBe(1);
    flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.pay).toHaveBeenCalledTimes(2);
    expect(backend.createOrder).toHaveBeenCalledTimes(1);
  });

  it('closing before paying is closed', async () => {
    const { flow } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_1' });
  });

  it('closing while a payment is waiting answers pending', async () => {
    const { flow } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.stop()).toEqual({ status: 'pending', orderId: 'ord_1' });
  });

  it.each(['paid', 'delivered'] as const)('pay that answers %s shows success and opens no page', async (state) => {
    const { flow, calls } = setup({ pay: { state } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('success');
    expect(calls.opened).toEqual([]);
    expect(calls.tabClosed).toBe(1);
    expect(calls.paid).toEqual(['ord_1']);
    expect(flow.stop()).toEqual({ status: 'paid', orderId: 'ord_1' });
  });

  it.each(['closed', 'refunded'] as const)('pay that answers %s shows not paid and opens no page', async (state) => {
    const { flow, calls } = setup({ pay: { state } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('closed');
    expect(calls.opened).toEqual([]);
    expect(calls.tabClosed).toBe(1);
    // Закрытый заказ меняется на новый молча, но один раз: сервер закрыл и его.
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_2' });
  });

  it('a poll that returns another order does not apply its result', async () => {
    const { flow, calls, setState } = setup({ polled: { orderId: 'ord_other' } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('paid');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls.get).toBe(1);
    expect(flow.view.screen).toBe('waiting');
    expect(calls.paid).toEqual([]);
  });

  it('a refunded order ends the wait with closed', async () => {
    const { flow, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('refunded');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('closed');
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_1' });
  });

  it('stop while pay is in flight closes the tab and never opens the page', async () => {
    let release!: () => void;
    const payGate = new Promise<void>((resolve) => (release = resolve));
    const { flow, calls } = setup({ payGate });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_1' });
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.tabClosed).toBe(1);
    expect(calls.opened).toEqual([]);
  });
  it('after a long time in the background one last check runs before timeout: a paid order is success', async () => {
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    const { flow, calls, setState, setVisible } = setup({ pay: { expiresAt } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setVisible(false);
    await vi.advanceTimersByTimeAsync(2_100);
    setState('paid');
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    setVisible(true);
    flow.resume();
    await vi.advanceTimersByTimeAsync(10);
    expect(flow.view.screen).toBe('success');
    expect(calls.paid).toEqual(['ord_1']);
  });

  it('the last check before timeout does not rescue an unpaid order', async () => {
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    const { flow, setVisible } = setup({ pay: { expiresAt } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setVisible(false);
    await vi.advanceTimersByTimeAsync(2_100);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    setVisible(true);
    flow.resume();
    await vi.advanceTimersByTimeAsync(10);
    expect(flow.view.screen).toBe('timeout');
  });

  it('closed from the backend before the deadline keeps polling: a late payment turns it into success', async () => {
    const { flow, calls, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('closed');
    setState('delivered');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(flow.view.screen).toBe('success');
    expect(calls.paid).toEqual(['ord_1']);
    expect(flow.stop()).toEqual({ status: 'paid', orderId: 'ord_1' });
  });

  it('closed keeps polling only until the deadline', async () => {
    const { flow, calls, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(17 * 60_000);
    expect(flow.view.screen).toBe('closed');
    const polls = calls.get;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.get).toBe(polls);
  });

  it('closed after the link expired is pending: the payment may still arrive', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const { flow, setState } = setup({ pay: { expiresAt } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(61_000);
    setState('closed');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(flow.view.screen).toBe('closed');
    expect(flow.stop()).toEqual({ status: 'pending', orderId: 'ord_1' });
  });

  it('closed before the link expired is closed', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const { flow, setState } = setup({ pay: { expiresAt } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_1' });
  });

  it('refunded stops the polling for good', async () => {
    const { flow, calls, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('refunded');
    await vi.advanceTimersByTimeAsync(2_000);
    const polls = calls.get;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls.get).toBe(polls);
  });

  it('a method picked while pay is in flight does not change the shown method', async () => {
    let release!: () => void;
    const payGate = new Promise<void>((resolve) => (release = resolve));
    const { flow, backend } = setup({ payGate });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    flow.setMethod('card');
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'sbp');
    expect(flow.view.method).toBe('sbp');
  });

  it('resume on the closed screen polls again: a late payment after a stay in the background turns it into success', async () => {
    const { flow, calls, setState, setVisible } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(2_100);
    expect(flow.view.screen).toBe('closed');
    setVisible(false);
    await vi.advanceTimersByTimeAsync(5_000);
    setVisible(true);
    flow.resume();
    setState('paid');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls.paid).toEqual(['ord_1']);
    expect(flow.view.screen).toBe('success');
  });

  it('a stale last poll of the old order does not cut the new order short after retry from closed', async () => {
    const expiresAt = new Date(Date.now() - 120_000).toISOString();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { flow, setState } = setup({ pay: { expiresAt }, payLater: {}, getGate: (call) => (call === 1 ? gate : undefined) });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(2_000);
    flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('waiting');
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('waiting');
  });

  it('a device clock far ahead of the server does not end the wait at once (no server time: a fresh link is never expired)', async () => {
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    const { flow } = setup({ pay: { expiresAt }, skewMs: 60 * 60_000 });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2_600);
    expect(flow.view.screen).toBe('waiting');
  });

  it('the deadline follows the server time of the order, not the device clock', async () => {
    const serverNow = Date.now();
    const expiresAt = new Date(serverNow + 15 * 60_000).toISOString();
    const { flow } = setup({ pay: { expiresAt, serverTime: new Date(serverNow).toISOString() }, skewMs: 10 * 60_000 });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(6 * 60_000 + 60_000);
    expect(flow.view.screen).toBe('waiting');
    await vi.advanceTimersByTimeAsync(9 * 60_000 + 60_000);
    expect(flow.view.screen).toBe('timeout');
  });

  it('a closed order with a device clock ahead of the server is closed while the link is still alive', async () => {
    const serverNow = Date.now();
    const expiresAt = new Date(serverNow + 15 * 60_000).toISOString();
    const { flow, setState } = setup({ pay: { expiresAt, serverTime: new Date(serverNow).toISOString() }, skewMs: 20 * 60_000 });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_1' });
  });

  it('polling stops once the order is paid', async () => {
    const { flow, calls, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('paid');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('success');
    const polls = calls.get;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.get).toBe(polls);
  });

  it('a refunded order after the link expired is closed', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const { flow, setState } = setup({ pay: { expiresAt } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(61_000);
    setState('refunded');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(flow.view.screen).toBe('closed');
    expect(flow.stop()).toEqual({ status: 'closed', orderId: 'ord_1' });
  });
});

describe('restored order', () => {
  it('waits for the order it was opened with and never creates another one', async () => {
    const { flow, backend, setState } = setup({ orderId: 'ord_1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('waiting');
    setState('paid');
    flow.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('success');
    expect(flow.stop()).toEqual({ status: 'paid', orderId: 'ord_1' });
    expect(backend.createOrder).not.toHaveBeenCalled();
  });

  it('shows the outcome at once when the order was paid while the game was dead', async () => {
    const { flow, calls } = setup({ orderId: 'ord_1', polled: { state: 'paid' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('success');
    expect(calls.paid).toEqual(['ord_1']);
  });

  it('starts clean when the order has no payment: the server may already have tied it to another method', async () => {
    const { flow, backend } = setup({ orderId: 'ord_lost', polled: { state: 'new' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view).toMatchObject({ screen: 'pick', busy: false });
    flow.setMethod('card');
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'card');
  });

  it('a sheet closed while such an order is being read creates nothing', async () => {
    let release = (): void => {};
    const { flow, backend } = setup({ orderId: 'ord_1', polled: { state: 'new' }, getGate: () => new Promise<void>((resolve) => (release = resolve)) });
    await vi.advanceTimersByTimeAsync(0);
    flow.stop();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.createOrder).not.toHaveBeenCalled();
  });

  it('retries the same order after a network failure', async () => {
    const { flow, backend } = setup({ orderId: 'ord_1', getGate: (call) => (call === 1 ? Promise.reject(new BackendError('NETWORK')) : undefined) });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('offline');
    flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('waiting');
    expect(backend.createOrder).not.toHaveBeenCalled();
  });
});

describe('methods of the order', () => {
  it('methods come from the order in server order, the first one is chosen', async () => {
    const { flow, backend } = setup({ created: { methods: ['card', 'sbp'] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.methods).toEqual(['card', 'sbp']);
    expect(flow.view.method).toBe('card');
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'card');
  });

  it('one method is chosen and the missing one cannot be picked', async () => {
    const { flow } = setup({ created: { methods: ['card'] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.method).toBe('card');
    flow.setMethod('sbp');
    expect(flow.view.method).toBe('card');
  });

  it('a method tapped before the order arrived gives way when the order does not offer it', async () => {
    const { flow } = setup({ created: { methods: ['sbp'] } });
    flow.setMethod('card');
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.method).toBe('sbp');
  });

  it('without methods both are offered', async () => {
    const { flow } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.methods).toEqual(['sbp', 'card']);
    expect(flow.view.method).toBe('sbp');
  });

  it('no method for the order makes payment unavailable', async () => {
    const { flow } = setup({ created: { methods: [] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('unavailable');
    expect(flow.stop()).toEqual({ status: 'failed', orderId: 'ord_1', reason: 'NO_PAYMENT_METHODS' });
  });

  it('a restored order that was never paid for and has no method is unavailable too', async () => {
    const { flow } = setup({ orderId: 'ord_1', polled: { state: 'new' }, created: { methods: [] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('unavailable');
    expect(flow.stop()).toEqual({ status: 'failed', orderId: 'ord_1', reason: 'NO_PAYMENT_METHODS' });
  });

  it('a method the player tapped survives a new order', async () => {
    const { flow, backend, setState } = setup({ created: { methods: ['sbp', 'card'] } });
    await vi.advanceTimersByTimeAsync(0);
    flow.setMethod('card');
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    setState('closed');
    await vi.advanceTimersByTimeAsync(2_000);
    flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.createOrder).toHaveBeenCalledTimes(2);
    expect(flow.view.screen).toBe('pick');
    expect(flow.view.method).toBe('card');
  });

  it.each(['paid', 'delivered'] as const)('a new order that is already %s shows success', async (state) => {
    const { flow, calls } = setup({ created: { state } });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('success');
    expect(calls.paid).toEqual(['ord_1']);
    expect(flow.stop()).toEqual({ status: 'paid', orderId: 'ord_1' });
  });
});

describe('closing while the order of a restored sheet is being read', () => {
  const never = (): Promise<void> => new Promise(() => {});

  it('answers pending with the id of the order', async () => {
    const { flow, backend } = setup({ orderId: 'ord_1', getGate: never });
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.getOrder).toHaveBeenCalledWith('ord_1');
    expect(flow.stop()).toEqual({ status: 'pending', orderId: 'ord_1' });
  });

  it('answers pending while the read is repeated after a lost connection', async () => {
    const { flow } = setup({ orderId: 'ord_1', getGate: (call) => (call === 1 ? Promise.reject(new BackendError('NETWORK')) : never()) });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('offline');
    flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.stop()).toEqual({ status: 'pending', orderId: 'ord_1' });
  });

  it('a read that failed answers failed', async () => {
    const { flow } = setup({ orderId: 'ord_1', getGate: () => Promise.reject(new BackendError('NETWORK')) });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.stop()).toEqual({ status: 'failed', reason: 'NETWORK' });
  });
});

describe('a purchase starts clean and the choice stays open', () => {
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const paid = async (over: Parameters<typeof setup>[0] = {}) => {
    const game = setup(over);
    await settle();
    game.flow.pay();
    await settle();
    expect(game.flow.view.screen).toBe('waiting');
    return game;
  };

  it('every purchase starts clean', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });
    const first = await paid();
    expect(first.flow.stop()).toEqual({ status: 'pending', orderId: 'ord_1' });
    const next = setup();
    await settle();
    expect(next.backend.getOrder).not.toHaveBeenCalled();
    expect(next.backend.createOrder).toHaveBeenCalledOnce();
    expect(next.flow.view).toMatchObject({ screen: 'pick', busy: false, method: 'sbp' });
    expect([...stored.keys()].filter((k) => k.includes('order'))).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('an old game server still takes the payment', async () => {
    const { flow, backend, calls } = setup({ banks: true, created: { orderId: 'ord_1', state: 'payment_pending', paymentUrl: PAY_URL } });
    await settle();
    expect(flow.view).toMatchObject({ screen: 'pick', busy: false, methods: ['sbp', 'card'] });
    flow.setMethod('card');
    flow.pay();
    await settle();
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'card');
    expect(calls.opened).toEqual([PAY_URL]);
    expect(flow.view.screen).toBe('waiting');
  });

  it('the waiting screen returns to the choice and still sees the payment', async () => {
    const { flow, calls, setState } = await paid();
    flow.back();
    expect(flow.view).toMatchObject({ screen: 'pick', busy: false });
    const before = calls.get;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls.get).toBe(before + 1);
    setState('paid');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('success');
    expect(calls.paid).toEqual(['ord_1']);
  });

  it('closing on the choice after a payment was started is pending', async () => {
    const { flow } = await paid();
    flow.back();
    expect(flow.stop()).toEqual({ status: 'pending', orderId: 'ord_1' });
  });

  it('the same method pays the same order', async () => {
    const { flow, backend } = await paid();
    flow.back();
    flow.pay();
    await settle();
    expect(vi.mocked(backend.pay).mock.calls).toEqual([['ord_1', 'sbp'], ['ord_1', 'sbp']]);
    expect(backend.createOrder).toHaveBeenCalledOnce();
    expect(flow.view.screen).toBe('waiting');
  });

  it('another method starts a new order at once', async () => {
    const { flow, backend, calls } = await paid();
    flow.back();
    flow.setMethod('card');
    flow.pay();
    await settle();
    expect(vi.mocked(backend.pay).mock.calls).toEqual([['ord_1', 'sbp'], ['ord_2', 'card']]);
    expect(calls.get, 'the former order is read once').toBe(1);
    expect(calls.opened).toHaveLength(2);
    expect(flow.view.screen).toBe('waiting');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(vi.mocked(backend.getOrder).mock.lastCall).toEqual(['ord_2']);
  });

  it('a paid order is found before switching the method', async () => {
    const { flow, backend, calls, setState } = await paid();
    flow.back();
    flow.setMethod('card');
    setState('paid');
    flow.pay();
    await settle();
    expect(flow.view.screen).toBe('success');
    expect(calls.paid).toEqual(['ord_1']);
    expect(backend.createOrder).toHaveBeenCalledOnce();
    expect(calls.opened).toHaveLength(1);
    expect(calls.tabClosed).toBe(1);
  });

  it('no connection while switching the method: nothing is created, retry goes on', async () => {
    const { flow, backend } = await paid({ getGate: (call) => (call === 1 ? Promise.reject(new BackendError('NETWORK')) : undefined) });
    flow.back();
    flow.setMethod('card');
    flow.pay();
    await settle();
    expect(flow.view.screen).toBe('offline');
    expect(backend.createOrder).toHaveBeenCalledOnce();
    flow.retry();
    await settle();
    expect(flow.view.screen).toBe('waiting');
    expect(vi.mocked(backend.pay).mock.lastCall).toEqual(['ord_2', 'card']);
  });

  it('a former order the server no longer knows does not stop the switch', async () => {
    const { flow, backend } = await paid({ getGate: () => Promise.reject(new BackendError('ORDER_CLOSED')) });
    flow.back();
    flow.setMethod('card');
    flow.pay();
    await settle();
    expect(vi.mocked(backend.pay).mock.lastCall).toEqual(['ord_2', 'card']);
  });

  it('a new order with another amount is shown first and not paid', async () => {
    const { flow, backend, calls } = await paid({ createdLater: { amountRub: '190.00' } });
    flow.back();
    flow.setMethod('card');
    flow.pay();
    await settle();
    expect(flow.view).toMatchObject({ screen: 'pick', busy: false, amountRub: '190.00', method: 'card' });
    expect(backend.pay).toHaveBeenCalledOnce();
    expect(calls.tabClosed).toBe(1);
    flow.pay();
    await settle();
    expect(vi.mocked(backend.pay).mock.lastCall).toEqual(['ord_2', 'card']);
  });

  it('an order that expired on the choice is replaced silently', async () => {
    const { flow, backend, setState } = await paid();
    flow.back();
    setState('closed', 'ord_1');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(flow.view.screen).toBe('pick');
    flow.pay();
    await settle();
    expect(vi.mocked(backend.pay).mock.lastCall).toEqual(['ord_2', 'sbp']);
    expect(flow.view.screen).toBe('waiting');
  });

  it('an order whose link ran out while nobody asked is replaced too', async () => {
    const { flow, backend } = await paid({ pay: { expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    flow.back();
    vi.setSystemTime(Date.now() + 61_000);
    flow.pay();
    await settle();
    expect(vi.mocked(backend.pay).mock.lastCall).toEqual(['ord_2', 'sbp']);
  });

  it('a new order the server closed before the tap is replaced silently', async () => {
    const { flow, backend } = setup();
    vi.mocked(backend.pay).mockRejectedValueOnce(new BackendError('ORDER_CLOSED'));
    await settle();
    flow.pay();
    await settle();
    expect(vi.mocked(backend.pay).mock.calls).toEqual([['ord_1', 'sbp'], ['ord_2', 'sbp']]);
    expect(flow.view.screen).toBe('waiting');
  });

  it('a former order paid while the new one is being taken shows success and opens nothing', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { flow, backend, calls, setState } = await paid({ getGate: (call) => (call === 1 ? gate : undefined) });
    flow.back();
    flow.setMethod('card');
    flow.pay();
    setState('paid');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('success');
    release();
    await settle();
    expect(backend.createOrder).toHaveBeenCalledOnce();
    expect(calls.paid).toEqual(['ord_1']);
    expect(calls.opened).toHaveLength(1);
  });

  it('success seen while the next tap is failing stays on the screen', async () => {
    const { flow, backend, setState } = await paid();
    let lose!: (err: Error) => void;
    vi.mocked(backend.pay).mockImplementationOnce(() => new Promise((_, reject) => (lose = reject)));
    flow.back();
    flow.pay();
    setState('paid');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen).toBe('success');
    lose(new BackendError('NETWORK'));
    await settle();
    expect(flow.view.screen).toBe('success');
    expect(flow.stop()).toEqual({ status: 'paid', orderId: 'ord_1' });
  });
});

describe('banks in the sheet', () => {
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const banks = async (over: Parameters<typeof setup>[0] = {}) => {
    const game = setup({ banks: true, pay: { sbpLink: SBP_LINK }, ...over });
    await settle();
    game.flow.pay();
    return game;
  };

  it('banks are shown for sbp when the host gives them', async () => {
    const { flow, backend } = await banks({ lastBank: TBANK });
    expect(flow.view.screen).toBe('banks');
    flow.allBanks();
    expect(flow.view.screen).toBe('banks-all');
    flow.back();
    expect(flow.view.screen).toBe('banks');
    flow.back();
    expect(flow.view.screen).toBe('pick');
    expect(backend.pay).not.toHaveBeenCalled();
    flow.setMethod('card');
    flow.pay();
    await settle();
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'card');
    expect(flow.view).toMatchObject({ screen: 'waiting', bank: null });
  });

  it('the bank application opens after a tap', async () => {
    const { flow, backend, calls, lastBank } = await banks();
    flow.pickBank(SBER);
    expect(flow.view).toMatchObject({ screen: 'banks', busy: true, bank: SBER });
    await settle();
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'sbp');
    expect(calls.opened).toEqual([inBank(SBER)]);
    expect(flow.view).toMatchObject({ screen: 'waiting', bank: SBER });
    expect(lastBank()).toEqual(SBER);
    flow.reopen();
    expect(calls.opened).toEqual([inBank(SBER), inBank(SBER)]);
  });

  it.each([undefined, 'https://evil.example/AS1'])('without a bank link the payment page opens (%s)', async (sbpLink) => {
    const { flow, calls } = await banks({ pay: { sbpLink } });
    flow.pickBank(SBER);
    await settle();
    expect(calls.opened).toEqual([PAY_URL]);
    expect(flow.view, 'the wait is not about the bank application').toMatchObject({ screen: 'waiting', bank: null });
    flow.reopen();
    expect(calls.opened).toEqual([PAY_URL, PAY_URL]);
  });

  it('a double tap on a bank pays once', async () => {
    const { flow, backend, calls } = await banks();
    flow.pickBank(SBER);
    flow.pickBank(SBER);
    flow.pickBank(TBANK);
    flow.allBanks();
    flow.back();
    await settle();
    expect(backend.pay).toHaveBeenCalledOnce();
    expect(calls.opened).toEqual([inBank(SBER)]);
  });

  it('another bank uses the same payment', async () => {
    const { flow, backend, calls } = await banks();
    flow.pickBank(SBER);
    await settle();
    flow.back();
    expect(flow.view.screen).toBe('pick');
    flow.pay();
    flow.pickBank(TBANK);
    await settle();
    expect(vi.mocked(backend.pay).mock.calls.map(([id]) => id)).toEqual(['ord_1', 'ord_1']);
    expect(backend.createOrder).toHaveBeenCalledOnce();
    expect(calls.opened).toEqual([inBank(SBER), inBank(TBANK)]);
    expect(flow.view.bank).toEqual(TBANK);
  });

  it('a missing bank application returns to the banks', async () => {
    const { flow, backend, calls, setState } = await banks();
    flow.pickBank(SBER);
    await settle();
    flow.openFailed();
    expect(flow.view).toMatchObject({ screen: 'banks', bankMissing: true, busy: false });
    flow.resume();
    expect(calls.events.map((e) => (e as { type: string }).type), 'the player went nowhere').not.toContain('returned');
    flow.pickBank(TBANK);
    expect(flow.view.bankMissing).toBe(false);
    await settle();
    expect(backend.createOrder).toHaveBeenCalledOnce();
    expect(calls.opened).toEqual([inBank(SBER), inBank(TBANK)]);
    flow.openFailed();
    setState('paid');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(flow.view.screen, 'the payment is seen from the banks too').toBe('success');
  });

  it('an order that expired on the banks keeps the screen and the tap takes a new one', async () => {
    const { flow, backend, setState } = await banks();
    flow.pickBank(SBER);
    await settle();
    flow.back();
    flow.pay();
    flow.allBanks();
    setState('closed', 'ord_1');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(flow.view.screen).toBe('banks-all');
    flow.pickBank(TBANK);
    await settle();
    expect(vi.mocked(backend.pay).mock.lastCall).toEqual(['ord_2', 'sbp']);
  });

  it('a bank whose application is missing is not remembered', async () => {
    const { flow, lastBank } = await banks({ lastBank: TBANK });
    flow.pickBank(SBER);
    await settle();
    expect(lastBank(), 'a sheet restored after the bank needs it').toEqual(SBER);
    flow.openFailed();
    expect(lastBank()).toEqual(TBANK);
    const first = await banks();
    first.flow.pickBank(SBER);
    await settle();
    first.flow.openFailed();
    expect(first.lastBank()).toBeNull();
  });

  it('the system back steps from the list to the tiles and to the choice, elsewhere it has no step', async () => {
    const { flow } = await banks();
    flow.allBanks();
    expect(flow.stepBack()).toBe(true);
    expect(flow.view.screen).toBe('banks');
    expect(flow.stepBack()).toBe(true);
    expect(flow.view.screen).toBe('pick');
    expect(flow.stepBack()).toBe(false);
    flow.pay();
    flow.pickBank(SBER);
    expect(flow.stepBack(), 'the payment is being made').toBe(false);
    await settle();
    expect(flow.stepBack()).toBe(false);
    expect(flow.view.screen).toBe('waiting');
  });

  it('a sheet restored after the bank opens the same bank again', async () => {
    const { flow, calls, backend } = setup({ banks: true, lastBank: SBER, orderId: 'ord_1', polled: { sbpLink: SBP_LINK, paymentUrl: PAY_URL, methods: ['card', 'sbp'] } });
    await settle();
    expect(flow.view).toMatchObject({ screen: 'waiting', method: 'sbp', bank: SBER });
    flow.reopen();
    expect(calls.opened).toEqual([inBank(SBER)]);
    flow.back();
    flow.pay();
    flow.pickBank(TBANK);
    await settle();
    expect(backend.pay).toHaveBeenCalledWith('ord_1', 'sbp');
    expect(backend.createOrder).not.toHaveBeenCalled();
  });
});

describe('polling after a return', () => {
  const page = async (over: Parameters<typeof setup>[0] = {}) => {
    const game = setup(over);
    await vi.advanceTimersByTimeAsync(0);
    game.flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    return game;
  };
  const askedDuring = async (calls: { get: number }, ms: number): Promise<number> => {
    const before = calls.get;
    await vi.advanceTimersByTimeAsync(ms);
    return calls.get - before;
  };

  it('asks at once, then every second for 30 seconds, then at the former pace', async () => {
    const { flow, calls } = await page();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(await askedDuring(calls, 10_000), 'every 5 seconds before the return').toBe(2);
    flow.resume();
    expect(await askedDuring(calls, 0), 'at once').toBe(1);
    expect(await askedDuring(calls, 30_000)).toBe(30);
    expect(await askedDuring(calls, 10_000), 'every 5 seconds again').toBe(2);
  });

  it('never asks twice at once: a slow answer moves the next question', async () => {
    let running = 0;
    let most = 0;
    const slow = async (): Promise<void> => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      running--;
    };
    const { flow, calls } = await page({ getGate: slow });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(calls.get).toBe(1);
    flow.resume();
    flow.resume();
    await vi.advanceTimersByTimeAsync(2_499);
    expect(calls.get, 'the first answer is still on its way').toBe(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(calls.get, 'asked at once after it').toBe(2);
    expect(await askedDuring(calls, 12_000), 'three seconds of answer and one of pause').toBe(3);
    expect(most).toBe(1);
  });

  it('does not wait for an answer lost while the game was frozen', async () => {
    const { flow, calls } = await page({ getGate: (call) => (call === 1 ? new Promise(() => {}) : undefined) });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls.get).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    flow.resume();
    expect(await askedDuring(calls, 1_000)).toBe(2);
  });

  it('is quick for an order the sheet came back to', async () => {
    const { calls } = setup({ orderId: 'ord_1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(await askedDuring(calls, 5_000)).toBe(5);
  });

  it('shows the outcome with the first answer after the return', async () => {
    const { flow, setState } = await page();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    setState('paid');
    flow.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('success');
  });
});

describe('steps of the window', () => {
  const types = (events: object[]) => events.map((e) => (e as { type: string }).type);

  it('reports each step once in its place', async () => {
    const { flow, calls, setState } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.setMethod('card');
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    flow.resume();
    flow.resume();
    await vi.advanceTimersByTimeAsync(0);
    setState('paid');
    flow.resume();
    await vi.advanceTimersByTimeAsync(2_000);
    flow.stop();
    expect(calls.events).toEqual([
      { type: 'sheet_opened' },
      { type: 'order_shown', orderId: 'ord_1' },
      { type: 'method_chosen', orderId: 'ord_1', method: 'card' },
      { type: 'pay_started', orderId: 'ord_1', method: 'card' },
      { type: 'link_opened', orderId: 'ord_1', method: 'card' },
      { type: 'returned', orderId: 'ord_1' },
      { type: 'paid', orderId: 'ord_1' },
      { type: 'closed', orderId: 'ord_1', screen: 'success' },
    ]);
  });

  it('reopening reports link_opened again and one return', async () => {
    const { flow, calls } = setup();
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    flow.resume();
    flow.reopen();
    flow.resume();
    flow.resume();
    expect(types(calls.events)).toEqual(['sheet_opened', 'order_shown', 'pay_started', 'link_opened', 'returned', 'link_opened', 'returned']);
  });

  it('closing during opening reports closed on opening', async () => {
    const { flow, calls } = setup({ payGate: new Promise(() => {}) });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    flow.stop();
    expect(calls.events.at(-1)).toEqual({ type: 'closed', orderId: 'ord_1', screen: 'opening' });
  });

  it('a restored live payment reports the return', async () => {
    const { flow, calls } = setup({ orderId: 'ord_1' });
    await vi.advanceTimersByTimeAsync(0);
    flow.resume();
    expect(types(calls.events)).toEqual(['returned']);
  });

  it.each([
    ['paid', ['returned', 'paid', 'closed']],
    ['delivered', ['returned', 'paid', 'closed']],
    ['closed', ['returned', 'closed']],
    ['refunded', ['returned', 'closed']],
  ] as const)('an order that became %s while the game was dead still reports the return first', async (state, steps) => {
    const { flow, calls } = setup({ orderId: 'ord_1', attemptId: 'attempt-1', polled: { state } });
    await vi.advanceTimersByTimeAsync(0);
    flow.resume();
    await vi.advanceTimersByTimeAsync(0);
    flow.stop();
    expect(types(calls.events)).toEqual(steps);
    expect(calls.events[0]).toEqual({ type: 'returned', orderId: 'ord_1' });
  });

  it('a restored order without a payment reports no return', async () => {
    const { calls } = setup({ orderId: 'ord_1', polled: { state: 'new' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(types(calls.events)).toEqual([]);
  });

  it('closed is the last step even when the order is read after it', async () => {
    let release = (): void => {};
    const { flow, calls } = setup({ orderId: 'ord_1', getGate: () => new Promise<void>((resolve) => (release = resolve)) });
    await vi.advanceTimersByTimeAsync(0);
    flow.stop();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(types(calls.events)).toEqual(['closed']);
  });

  it('an order without a method is never shown', async () => {
    const { flow, calls } = setup({ created: { methods: [] } });
    await vi.advanceTimersByTimeAsync(0);
    flow.stop();
    expect(calls.events).toEqual([{ type: 'sheet_opened' }, { type: 'closed', orderId: 'ord_1', screen: 'unavailable' }]);
  });

  it('a new price is not a second order_shown, and the payment starts with the new order', async () => {
    const { flow, calls } = setup({ createdLater: { amountRub: '190.00' } });
    await vi.advanceTimersByTimeAsync(0);
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    flow.back();
    flow.setMethod('card');
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view).toMatchObject({ screen: 'pick', amountRub: '190.00' });
    flow.pay();
    await vi.advanceTimersByTimeAsync(0);
    expect(types(calls.events).filter((type) => type === 'order_shown')).toHaveLength(1);
    expect(calls.events.at(-2)).toEqual({ type: 'pay_started', orderId: 'ord_2', method: 'card' });
  });

  it('retry after a lost connection shows the order once', async () => {
    const { flow, calls } = setup({ createFails: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(flow.view.screen).toBe('offline');
    flow.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(types(calls.events)).toEqual(['sheet_opened', 'order_shown']);
  });

  it('a sheet brought back before it had an order goes on with the attempt', async () => {
    const { calls } = setup({ attemptId: 'attempt-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(types(calls.events)).toEqual(['order_shown']);
  });

  it('a sheet brought back with its order and attempt reports only the return', async () => {
    const { flow, calls } = setup({ orderId: 'ord_1', attemptId: 'attempt-1' });
    await vi.advanceTimersByTimeAsync(0);
    flow.resume();
    expect(types(calls.events)).toEqual(['returned']);
  });
});
