import {
  BackendError,
  type BackendErrorCode,
  type Bank,
  type BuyResult,
  type GameBackend,
  type OrderView,
  type PayMethod,
  type SheetEventType,
} from './types.js';
import { bankLink } from './urls.js';

const POLL_FAST_MS = 2_000;
const POLL_SLOW_MS = 5_000;
// Игрок вернулся со страницы банка: исход вот-вот станет известен.
const POLL_BACK_MS = 1_000;
const BACK_FOR_MS = 30_000;
// Система могла заморозить игру вместе с запросом: такой ответ не ждём.
const LOST_MS = 10_000;
const FAST_FOR_MS = 2 * 60_000;
const AFTER_EXPIRY_MS = 60_000;
const NO_EXPIRY_LIMIT_MS = 16 * 60_000;

export type Screen =
  | 'pick'
  | 'banks'
  | 'banks-all'
  | 'opening'
  | 'waiting'
  | 'blocked'
  | 'success'
  | 'closed'
  | 'timeout'
  | 'offline'
  | 'unavailable';

export interface FlowView {
  screen: Screen;
  method: PayMethod;
  /** Чем можно оплатить заказ, в порядке сервера. */
  methods: readonly PayMethod[];
  busy: boolean;
  /** Банк, который нажали, а на ожидании тот, чьё приложение открыто. null: оплата идёт страницей. */
  bank: Bank | null;
  /** Приложения нажатого банка на телефоне нет. */
  bankMissing: boolean;
  /** Игрок уже вернулся от банка или со страницы оплаты: мог заплатить, просить его об этом снова нельзя. */
  returned: boolean;
  amountRub: string | null;
  reason: string;
}

export interface PayTab {
  go(url: string): void;
  close(): void;
}

export interface FlowDeps {
  backend: GameBackend;
  productId: string;
  /** Заказ, который окно ждало до перезапуска игры. */
  orderId?: string;
  attemptId?: string;
  /** Банки в окне: хозяин умеет открывать их приложения. Нет: СБП идёт страницей оплаты. */
  banks?: { last(): Bank | null; remember(bank: Bank | null): void };
  isAllowedUrl(url: string): boolean;
  openTab(): PayTab | null;
  openUrl(url: string): void;
  onPaid(orderId: string): void;
  event(type: SheetEventType, order: OrderView | null, details: { method?: PayMethod; screen?: Screen }): void;
  render(): void;
  now(): number;
  isVisible(): boolean;
}

export interface Flow {
  view: FlowView;
  pay(): void;
  setMethod(method: PayMethod): void;
  pickBank(bank: Bank): void;
  allBanks(): void;
  back(): void;
  /** Системная «Назад»: true, если у банков был шаг назад. */
  stepBack(): boolean;
  openFailed(): void;
  reopen(): void;
  retry(): void;
  resume(): void;
  stop(): BuyResult;
}

const RETRYABLE: readonly BackendErrorCode[] = ['NETWORK', 'PAYMENT_STATUS_UNKNOWN'];

export function startFlow(deps: FlowDeps): Flow {
  const view: FlowView = { screen: 'pick', method: 'sbp', methods: ['sbp', 'card'], busy: true, bank: null, bankMissing: false, returned: false, amountRub: null, reason: '' };
  let order: OrderView | null = null;
  /** Что повторить на «Нет связи». */
  let again: () => Promise<void> = create;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let waitStarted = 0;
  let deadline = 0;
  let receivedAt = 0;
  let linkLifeMs: number | null = null;
  let epoch = 0;
  let paidSent = false;
  let stopped = false;
  let polling = false;
  let backUntil = 0;
  let askedAt: number | null = null;
  let askAgain = false;
  /** Сервер закрыл заказ, а окно ещё открыто. */
  let over = false;
  let refunded = false;
  /** Каким способом нажали «Оплатить» по этому заказу. */
  let paidBy: PayMethod | null = null;
  /** Заказ, с которым окно подняли после перезапуска игры, ещё читается: платёж у него мог быть. */
  let reading = false;
  /** Игрок сам нажал способ или уже платил им: порядок сервера его выбор не перетирает. */
  let chosen = false;
  /** Банк прошлого раза до нажатого: он остаётся, если приложения нажатого нет. */
  let formerBank: Bank | null = null;
  /** Ссылку оплаты открыли, а возврата из неё ещё не было. */
  let linkOpen = false;
  let orderShown = !!deps.orderId;

  // Закрытие это последний шаг: заказ, прочитанный после него, о себе уже не сообщает.
  function event(type: SheetEventType, details: { method?: PayMethod; screen?: Screen } = {}): void {
    if (!stopped) deps.event(type, order, details);
  }

  function linkOpened(): void {
    linkOpen = true;
    view.returned = false;
    event('link_opened', { method: view.method });
  }

  /** Прежний заказ окну больше не нужен, его опрос кончается вместе с ним. */
  function drop(): void {
    epoch++;
    polling = false;
    clearTimeout(pollTimer);
    order = null;
    paidBy = null;
    over = false;
    refunded = false;
    linkLifeMs = null;
  }

  function adopt(next: OrderView): void {
    drop();
    order = next;
    view.amountRub = next.amountRub;
    view.methods = next.methods ?? ['sbp', 'card'];
    if (!chosen || !view.methods.includes(view.method)) view.method = view.methods[0] ?? view.method;
  }

  function linkExpired(): boolean {
    return linkLifeMs !== null && deps.now() - receivedAt >= linkLifeMs;
  }

  /** Куда вести игрока за оплатой: в приложение банка, если есть его ссылка, иначе на страницу. */
  function payLink(): string | null {
    const direct = view.bank && bankLink(view.bank, order?.sbpLink);
    if (direct) return direct;
    const url = order?.paymentUrl ?? '';
    return deps.isAllowedUrl(url) ? url : null;
  }

  function go(screen: Screen): void {
    // Оплачено: другого экрана у этой покупки уже не будет.
    if (stopped || (paidSent && screen !== 'success')) return;
    view.screen = screen;
    deps.render();
  }

  function fail(err: unknown): void {
    const code = err instanceof BackendError ? err.code : 'NETWORK';
    view.reason = code;
    view.busy = false;
    if (RETRYABLE.includes(code)) return go('offline');
    if (code === 'ORDER_CLOSED') return go('closed');
    go('unavailable');
  }

  async function create(): Promise<void> {
    again = create;
    drop();
    view.busy = true;
    view.amountRub = null;
    go('pick');
    let next: OrderView;
    try {
      next = await deps.backend.createOrder(deps.productId);
    } catch (err) {
      return fail(err);
    }
    adopt(next);
    if (isPaid(next)) return succeed(next);
    offer();
  }

  /** Новому заказу нужен способ оплаты: без него выбирать нечего. */
  function offer(): void {
    view.busy = false;
    if (view.methods.length > 0) {
      go('pick');
      if (!orderShown) event('order_shown');
      orderShown = true;
      return;
    }
    view.reason = 'NO_PAYMENT_METHODS';
    go('unavailable');
  }

  async function restore(orderId: string): Promise<void> {
    again = () => restore(orderId);
    view.busy = true;
    go('pick');
    let saved: OrderView;
    reading = true;
    try {
      saved = await deps.backend.getOrder(orderId);
    } catch (err) {
      return fail(err);
    } finally {
      reading = false;
    }
    if (stopped) return;
    // Прошлый pay мог не дождаться ответа, и сервер уже связал заказ со способом, а ссылки игрок не видел.
    if (saved.state === 'new') return create();
    adopt(saved);
    view.busy = false;
    if (saved.sbpLink) {
      chosen = true;
      view.method = paidBy = 'sbp';
      view.bank = deps.banks?.last() ?? null;
    }
    view.returned = true;
    event('returned');
    receivedAt = deps.now();
    linkLifeMs = linkLife(saved, receivedAt);
    back();
    wait();
    apply(saved);
  }

  async function startPayment(bank: Bank | null): Promise<void> {
    again = () => startPayment(bank);
    event('pay_started', { method: view.method });
    const tab = deps.openTab();
    view.busy = true;
    view.bank = bank;
    view.bankMissing = false;
    if (!bank) go('opening');
    else go(view.screen === 'banks-all' ? 'banks-all' : 'banks');
    let next: OrderView | null;
    try {
      next = await payOrder();
    } catch (err) {
      tab?.close();
      return fail(err);
    }
    if (!next || stopped || paidSent) return tab?.close();
    order = next;
    over = false;
    receivedAt = deps.now();
    linkLifeMs = linkLife(next, receivedAt);
    view.busy = false;
    // Платёж уже кончился, пока окно было открыто: страницу не открываем.
    if (isPaid(next) || isOver(next)) {
      tab?.close();
      polling = true;
      apply(next);
      if (over) go('closed');
      return;
    }
    if (bank && !bankLink(bank, next.sbpLink)) view.bank = null;
    const url = payLink();
    if (!url) {
      tab?.close();
      view.reason = 'BAD_PAYMENT_URL';
      return go('unavailable');
    }
    if (!tab) return go('blocked');
    // Сразу, а не на возврате: игру могут убить, пока игрок в банке, и ожиданию нужен этот банк.
    if (view.bank && deps.banks) {
      formerBank = deps.banks.last();
      deps.banks.remember(view.bank);
    }
    tab.go(url);
    linkOpened();
    wait();
  }

  /**
   * Платёж выбранным способом. У заказа способ один, а закрытый заказ не оплатить, поэтому тогда берётся новый,
   * не больше одного раза за нажатие. null: платить нечего или рано, экран об этом уже сказал.
   */
  async function payOrder(): Promise<OrderView | null> {
    let renewed = hasPayment(order) && (paidBy !== view.method || over || linkExpired());
    while (order) {
      if (renewed && !(await renew(order.orderId))) return null;
      paidBy = view.method;
      const next = await deps.backend.pay(order.orderId, view.method).catch((err: unknown) => {
        if (!renewed && isGone(err)) return null;
        throw err;
      });
      if (stopped || paidSent || (next && (renewed || !isOver(next)))) return next;
      renewed = true;
    }
    return null;
  }

  /** Новый заказ вместо прежнего. Деньги за прежний могли успеть прийти, поэтому сначала он один раз читается. */
  async function renew(orderId: string): Promise<boolean> {
    const { amountRub, method } = view;
    const old = await deps.backend.getOrder(orderId).catch((err: unknown) => {
      if (isGone(err)) return null;
      throw err;
    });
    if (old && isPaid(old)) succeed(old);
    if (stopped || paidSent) return false;
    const next = await deps.backend.createOrder(deps.productId);
    if (stopped || paidSent) return false;
    adopt(next);
    if (isPaid(next)) succeed(next);
    // Цена или способы другие, чем были на кнопке: игрок сначала их видит.
    else if (view.amountRub === amountRub && view.method === method && view.methods.length > 0) return true;
    else offer();
    return false;
  }

  function wait(): void {
    waitStarted = deps.now();
    polling = true;
    askedAt = null;
    askAgain = false;
    deadline = linkLifeMs === null ? waitStarted + NO_EXPIRY_LIMIT_MS : receivedAt + linkLifeMs + AFTER_EXPIRY_MS;
    go('waiting');
    schedule();
  }

  function schedule(delay?: number): void {
    clearTimeout(pollTimer);
    if (stopped || !polling) return;
    pollTimer = setTimeout(() => void poll(), delay ?? pace());
  }

  function pace(): number {
    if (deps.now() < backUntil) return POLL_BACK_MS;
    return deps.now() - waitStarted < FAST_FOR_MS ? POLL_FAST_MS : POLL_SLOW_MS;
  }

  function back(): void {
    backUntil = deps.now() + BACK_FOR_MS;
  }

  async function poll(): Promise<void> {
    if (!order || stopped || !polling) return;
    if (!deps.isVisible()) return;
    if (askedAt !== null && deps.now() - askedAt < LOST_MS) {
      askAgain = true;
      return;
    }
    const asked = (askedAt = deps.now());
    askAgain = false;
    const last = deps.now() >= deadline;
    const mine = epoch;
    const polled = order.orderId;
    try {
      const next = await deps.backend.getOrder(polled);
      if (next.orderId === polled && mine === epoch) apply(next);
    } catch {
    }
    // Пока ждали, этот запрос признали потерянным и спросили заново: дальше ведёт новый.
    if (stopped || !polling || mine !== epoch || askedAt !== asked) return;
    askedAt = null;
    if (!last) return schedule(askAgain ? 0 : undefined);
    polling = false;
    if (view.screen === 'waiting') go('timeout');
  }

  function apply(next: OrderView): void {
    if (stopped || !polling) return;
    if (isPaid(next)) return succeed(next);
    if (!isOver(next)) return;
    over = true;
    refunded = next.state === 'refunded';
    if (refunded) polling = false;
    // На выборе и у банков экран стоит: следующее нажатие само возьмёт новый заказ.
    if (view.screen === 'waiting') go('closed');
  }

  function succeed(paid: OrderView): void {
    if (stopped) return;
    polling = false;
    if (!paidSent) {
      paidSent = true;
      deps.onPaid(paid.orderId);
      event('paid');
    }
    go('success');
  }

  if (!deps.orderId && !deps.attemptId) event('sheet_opened');
  void (deps.orderId ? restore(deps.orderId) : create());

  return {
    view,
    pay() {
      if (!order || view.busy) return;
      view.bankMissing = false;
      if (deps.banks && view.method === 'sbp') go('banks');
      else void startPayment(null);
    },
    setMethod(method) {
      if (view.screen === 'pick' && view.methods.includes(method)) {
        chosen = true;
        view.method = method;
        event('method_chosen', { method });
      }
    },
    pickBank(bank) {
      if (order && !view.busy) void startPayment(bank);
    },
    allBanks() {
      if (!view.busy) go('banks-all');
    },
    back() {
      if (!view.busy) go(view.screen === 'banks-all' ? 'banks' : 'pick');
    },
    stepBack() {
      if (view.busy || (view.screen !== 'banks' && view.screen !== 'banks-all')) return false;
      this.back();
      return true;
    },
    openFailed() {
      if (view.screen !== 'waiting' || !view.bank) return;
      linkOpen = false;
      view.bankMissing = true;
      deps.banks?.remember(formerBank);
      go('banks');
    },
    reopen() {
      const url = payLink();
      if (!url) return;
      deps.openUrl(url);
      linkOpened();
      if (view.screen === 'blocked') wait();
    },
    retry() {
      void (view.screen === 'offline' ? again() : create());
    },
    resume() {
      if (linkOpen) {
        linkOpen = false;
        view.returned = true;
        event('returned');
        if (view.screen === 'waiting') go('waiting');
      }
      if (!polling) return;
      back();
      schedule(0);
    },
    stop() {
      // closed обещает, что денег не будет, а про читаемый заказ это ещё неизвестно.
      const result: BuyResult = reading
        ? { status: 'pending', orderId: deps.orderId }
        : resultOf(view, order, over, !refunded && linkExpired());
      event('closed', { screen: view.screen });
      stopped = true;
      clearTimeout(pollTimer);
      return result;
    },
  };
}

/** Заказа, который можно оплатить, у сервера игры больше нет. */
function isGone(err: unknown): boolean {
  return err instanceof BackendError && err.code === 'ORDER_CLOSED';
}

function isPaid(order: OrderView): boolean {
  return order.state === 'paid' || order.state === 'delivered';
}

function isOver(order: OrderView): boolean {
  return order.state === 'closed' || order.state === 'refunded';
}

function linkLife(order: OrderView, receivedAt: number): number | null {
  const expires = order.expiresAt ? Date.parse(order.expiresAt) : NaN;
  if (Number.isNaN(expires)) return null;
  const server = order.serverTime ? Date.parse(order.serverTime) : NaN;
  if (!Number.isNaN(server)) return expires - server;
  return expires > receivedAt ? expires - receivedAt : null;
}

function resultOf(view: FlowView, order: OrderView | null, over: boolean, mayStillPay: boolean): BuyResult {
  const id = order ? { orderId: order.orderId } : {};
  switch (view.screen) {
    case 'success':
      return { status: 'paid', ...id };
    case 'timeout':
      return { status: 'pending', ...id };
    case 'offline':
    case 'unavailable':
      return { status: 'failed', ...id, reason: view.reason };
    default:
      return { status: (over ? mayStillPay : hasPayment(order)) ? 'pending' : 'closed', ...id };
  }
}

function hasPayment(order: OrderView | null): boolean {
  return order !== null && (order.state === 'payment_pending' || order.paymentUrl !== undefined);
}
