import type { Screen } from './flow.js';

export type PayMethod = 'sbp' | 'card';

export type OrderState = 'new' | 'payment_pending' | 'paid' | 'delivered' | 'closed' | 'refunded';

export interface OrderView {
  orderId: string;
  productId: string;
  amountRub: string;
  state: OrderState;
  paymentUrl?: string;
  expiresAt?: string;
  serverTime?: string;
  /** Чем можно оплатить этот заказ, в порядке X-Hub. Поля нет: окно предлагает СБП и карту. */
  methods?: PayMethod[];
  /** Id платежа X-Hub: нужен, только если ссылка оплаты его не несёт (голая ссылка банка). */
  paymentId?: string;
  /** Ссылка СБП платежа вида https://qr.nspk.ru/...: с ней окно открывает приложение банка, без неё страницу оплаты. */
  sbpLink?: string;
}

/** Банк в окне Android: чем открывается его приложение и что видит игрок. */
export interface Bank {
  id: string;
  name: string;
  /** Короткое имя для плитки и ожидания. */
  short: string;
  schema: string;
  /** Картинка строкой data: или null. */
  logo: string | null;
}

export interface GameBackend {
  createOrder(productId: string): Promise<OrderView>;
  pay(orderId: string, method: PayMethod): Promise<OrderView>;
  getOrder(orderId: string): Promise<OrderView>;
  steps?(event: SheetEvent): void;
}

export const BACKEND_ERROR_CODES = [
  'UNKNOWN_PRODUCT',
  'ALREADY_OWNED',
  'TOO_MANY_ORDERS',
  'ORDER_CLOSED',
  'PAYMENT_CREATE_FAILED',
  'PAYMENT_STATUS_UNKNOWN',
  'UNAUTHORIZED',
  'NETWORK',
] as const;

export type BackendErrorCode = (typeof BACKEND_ERROR_CODES)[number];

export class BackendError extends Error {
  readonly code: BackendErrorCode;

  constructor(code: BackendErrorCode, message: string = code) {
    super(message);
    this.name = 'BackendError';
    this.code = code;
  }
}

export interface BuyResult {
  status: 'paid' | 'pending' | 'closed' | 'failed';
  orderId?: string;
  reason?: string;
}

export interface ProductDisplay {
  title: string;
  description: string;
  /** Картинка товара: https или data:image/png|jpeg|webp;base64 до 1 МБ. SDK её не перерисовывает. */
  icon?: string;
}

export type SheetEventType = 'sheet_opened' | 'order_shown' | 'method_chosen' | 'pay_started' | 'link_opened' | 'returned' | 'paid' | 'closed';

/** Шаг окна: что сделал игрок. Исхода здесь нет, исход это ответ buy и сервер игры. */
export interface SheetEvent {
  type: SheetEventType;
  productId: string;
  attemptId: string;
  orderId?: string;
  /** Часы устройства, мс. */
  at: number;
  method?: PayMethod;
  /** Только у `closed`: на каком экране закрыли. */
  screen?: Screen;
}

export type Locale = 'ru' | 'en';
export type Theme = 'dark' | 'light' | 'auto';

export type BridgeIn =
  | { v: 1; type: 'open'; productId: string; display: ProductDisplay; orderId?: string; attemptId?: string }
  | { v: 1; type: 'reply'; id: number; ok: boolean; status?: number; body: unknown }
  | { v: 1; type: 'resume' }
  | { v: 1; type: 'open_failed' }
  | { v: 1; type: 'back' }
  | { v: 1; type: 'close' };

export type BridgeOut =
  | { v: 1; type: 'request'; id: number; action: 'create' | 'pay' | 'get'; body: Record<string, string> }
  | { v: 1; type: 'open_url'; url: string }
  | { v: 1; type: 'paid'; orderId: string }
  | { v: 1; type: 'event'; event: SheetEvent; step?: string }
  | { v: 1; type: 'closed'; result: BuyResult };

declare global {
  interface Window {
    XHubSheet?: { deliver(msg: BridgeIn): boolean | void };
    XHubHost?: { post(json: string): void };
  }
}
