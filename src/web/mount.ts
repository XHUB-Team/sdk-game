import { lastBank, rememberBank, renderBanks, updateBanks } from './banks.js';
import { clearBridgeHandlers, hasBridge, post, setBridgeHandlers, type BridgeHandlers } from './bridge.js';
import { startFlow, type Flow, type PayTab, type Screen } from './flow.js';
import { createFrame } from './sheet.js';
import { TEXTS } from './texts.js';
import type { Bank, BuyResult, GameBackend, Locale, OrderView, PayMethod, ProductDisplay, SheetEvent, SheetEventType, Theme } from './types.js';
import { isAllowedPaymentUrl, stepUrl } from './urls.js';
import { uuidV4 } from './uuid.js';
import { renderScreen, updatePick, type Actions } from './views.js';

export interface MountOptions {
  backend: GameBackend;
  locale?: Locale;
  theme?: Theme;
  container?: HTMLElement;
  extraOrigins?: string[];
  /** Шаги окна для аналитики игры. Выдавать товар по ним нельзя: это подсказка, а не исход. */
  onEvent?: (event: SheetEvent) => void;
}

export interface XHubSheet {
  buy(productId: string, display: ProductDisplay): Promise<BuyResult>;
  close(): void;
  destroy(): void;
}

/** `banks` передаёт только родная библиотека: она умеет открывать приложения банков. */
export function mountXHubSheet(opts: MountOptions, banks?: readonly Bank[]): XHubSheet {
  const t = TEXTS[opts.locale ?? 'ru'];
  const theme = opts.theme ?? 'light';
  const bridge = hasBridge();
  let flow: Flow | null = null;
  let product: ProductDisplay | null = null;
  let shown: HTMLElement | null = null;
  let finish: ((result: BuyResult) => void) | null = null;
  let destroyed = false;

  const frame = createFrame({ gameElement: opts.container, onClosed: end });
  frame.setLabel(t.dialog);

  const actions: Actions = {
    close: () => frame.close(),
    setMethod: (m) => flow?.setMethod(m),
    pay: () => flow?.pay(),
    pickBank: (bank) => flow?.pickBank(bank),
    allBanks: () => flow?.allBanks(),
    back: () => flow?.back(),
    reopen: () => flow?.reopen(),
    retry: () => flow?.retry(),
  };

  function end(): void {
    const result = flow?.stop();
    flow = null;
    shown = null;
    if (result) finish?.(result);
    finish = null;
  }

  function render(): void {
    if (!flow || !product) return;
    const { view } = flow;
    const { screen } = view;
    if (shown && (screen === 'pick' || screen === 'opening') && updatePick(shown, view, t)) return;
    if (screen === 'banks' || screen === 'banks-all') {
      if (shown && updateBanks(shown, view)) return;
      shown = renderBanks(view, banks ?? [], t, actions);
    } else shown = renderScreen(screen, view, product, t, actions);
    frame.show(shown);
  }

  function openTab(): PayTab | null {
    if (bridge) return { go: (url) => post({ v: 1, type: 'open_url', url }), close: () => {} };
    const tab = window.open('', '_blank');
    if (!tab) return null;
    tab.opener = null;
    return { go: (url) => tab.location.replace(url), close: () => tab.close() };
  }

  function openUrl(url: string): void {
    if (bridge) post({ v: 1, type: 'open_url', url });
    else window.open(url, '_blank', 'noopener');
  }

  /** Шаг окна: в X-Hub, мосту и игре. Обработчик игры окно не ждёт, его ошибка окно не ломает. */
  function report(productId: string, attemptId: string, type: SheetEventType, order: OrderView | null, details: { method?: PayMethod; screen?: Screen }): void {
    const event: SheetEvent = { type, productId, attemptId, ...(order ? { orderId: order.orderId } : {}), at: Date.now(), ...details };
    const step = type === 'link_opened' || type === 'returned' || type === 'closed' ? stepUrl(order, type, details.screen, opts.extraOrigins) : null;
    if (step) {
      // В панели Android сеть странице закрыта (CSP): там этот же шаг по сообщению моста шлёт библиотека.
      try {
        navigator.sendBeacon?.(step);
      } catch {
        // Воронка не повод ронять окно.
      }
    }
    if (bridge) post({ v: 1, type: 'event', event, ...(step ? { step } : {}) });
    queueMicrotask(() => opts.backend.steps?.(event));
    const onEvent = opts.onEvent;
    if (onEvent) queueMicrotask(() => onEvent(event));
  }

  function onVisibility(): void {
    if (document.visibilityState === 'visible') flow?.resume();
  }
  document.addEventListener('visibilitychange', onVisibility);

  function start(productId: string, display: ProductDisplay, orderId?: string, attemptId?: string): Promise<BuyResult> {
    if (destroyed) return Promise.resolve({ status: 'failed', reason: 'DESTROYED' });
    if (flow) return Promise.resolve({ status: 'failed', reason: 'BUSY' });
    frame.setTheme(theme);
    product = display;
    const attempt = attemptId ?? uuidV4();
    flow = startFlow({
      backend: opts.backend,
      productId,
      orderId,
      attemptId,
      banks: banks && { last: () => lastBank(banks), remember: rememberBank },
      isAllowedUrl: (url) => isAllowedPaymentUrl(url, opts.extraOrigins),
      openTab,
      openUrl,
      onPaid: (orderId) => bridge && post({ v: 1, type: 'paid', orderId }),
      event: (type, order, details) => report(productId, attempt, type, order, details),
      render,
      now: () => Date.now(),
      isVisible: () => document.visibilityState === 'visible',
    });
    render();
    frame.open();
    return new Promise((resolve) => (finish = resolve));
  }

  const handlers: BridgeHandlers = {
    open: (productId, display, orderId, attemptId) => flow || void start(productId, display, orderId, attemptId).then((result) => post({ v: 1, type: 'closed', result })),
    resume: () => flow?.resume(),
    openFailed: () => flow?.openFailed(),
    close: () => frame.close(),
    back() {
      if (flow?.stepBack()) return true;
      frame.close();
      return false;
    },
  };
  if (bridge) setBridgeHandlers(handlers);

  return {
    buy: (productId, display) => start(productId, display),
    close: () => frame.close(),
    destroy() {
      destroyed = true;
      end();
      document.removeEventListener('visibilitychange', onVisibility);
      if (bridge) clearBridgeHandlers(handlers);
      frame.destroy();
    },
  };
}
