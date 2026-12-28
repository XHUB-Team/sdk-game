import type { FlowView, Screen } from './flow.js';
import { formatRub, type Texts } from './texts.js';
import type { Bank, PayMethod, ProductDisplay } from './types.js';
import { titleLetters } from './graphemes.js';

type Child = Node | string | null | false | undefined;
type Attrs = Record<string, string | number | boolean | null | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    el.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children) if (child !== null && child !== false && child !== undefined) el.append(child);
  return el;
}

export function svg(markup: string, className?: string): Element {
  const tpl = document.createElement('template');
  tpl.innerHTML = markup;
  const el = tpl.content.firstElementChild as Element;
  el.setAttribute('aria-hidden', 'true');
  if (className) el.setAttribute('class', className);
  return el;
}

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"';
const ICON_CLOSE = `<svg viewBox="0 0 24 24" ${STROKE}><path d="M6 6l12 12M18 6L6 18"/></svg>`;
const ICON_ITEM = `<svg viewBox="0 0 24 24" ${STROKE}><path d="M5 8h14l-1 12H6z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/></svg>`;
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICON_FAIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 6.5v7"/><path d="M12 17.5v.01"/></svg>';
const ICON_OFFLINE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l16 16"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M5 12.5a10 10 0 0 1 5.2-2.7"/><path d="M14.3 9.9A10 10 0 0 1 19 12.5"/><path d="M12 20v.01"/></svg>';
const DONE_RING = '<svg viewBox="0 0 44 44" fill="none"><circle cx="22" cy="22" r="21" stroke="currentColor" stroke-width="2"/></svg>';
const SBP_MARK = '<svg viewBox="0 0 42 49"><path d="M12.2 24.5 5.9 28.2 0 38.5l23.9-14z" fill="#874691"/><path d="m30.3 14-6.4 3.7-5.8 10.2L42 14z" fill="#DA1844"/><path d="M23.9 10.3 18.1 0v49l5.8-10.3z" fill="#F9B229"/><path d="m18.1 0 5.8 10.3 6.4 3.7H42z" fill="#F07F1A"/><path d="M18.1 21.1V49l5.8-10.3v-7.4z" fill="#72B22C"/><path d="m30.3 35-6.4 3.7L18.1 49 42 35z" fill="#00743E"/><path d="M0 10.5v28l5.9-10.3v-7.4z" fill="#5F5A94"/><path d="M18.1 21.1 0 10.5l5.9 10.3 24.4 14.2H42z" fill="#0D90CD"/></svg>';
const MIR_MARK = '<svg viewBox="30 11.75 354 98.25"><defs><linearGradient id="mir-tail" x1="370" y1="0" x2="290" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1F5CD7"/><stop offset="1" stop-color="#02AEFF"/></linearGradient></defs><path d="m31 13h33c3 0 12-1 16 13 3 9 7 23 13 44h2c6-22 11-37 13-44 4-14 14-13 18-13h31v96h-32v-57h-2l-17 57h-24l-17-57h-3v57h-31m139-96h32v57h3l21-47c4-9 13-10 13-10h30v96h-32v-57h-2l-21 47c-4 9-14 10-14 10h-30m142-29v29h-30v-50h98c-4 12-18 21-34 21" fill="var(--pay-mir)"/><path d="m382 53c4-18-8-40-34-40h-68c2 21 20 40 39 40" fill="url(#mir-tail)"/></svg>';

export interface Actions {
  close(): void;
  setMethod(method: PayMethod): void;
  pay(): void;
  pickBank(bank: Bank): void;
  allBanks(): void;
  back(): void;
  reopen(): void;
  retry(): void;
}

function button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: cls }, text);
  b.addEventListener('click', onClick);
  return b;
}

const ICON_MAX_BYTES = 1024 * 1024;
const ICON_TIMEOUT_MS = 3_000;
const DATA_ICON = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]*={0,2})$/;
const SUCCESS_HOLD_MS = 2_000;
const SUCCESS_RING = '<svg viewBox="0 0 72 72" fill="none"><circle cx="36" cy="36" r="34" stroke="currentColor" stroke-width="2.5"/></svg>';

/** Картинка от игры: https или data: PNG, JPEG, WebP до 1 МБ. Другое окно не грузит. */
export function isIcon(icon: unknown): icon is string {
  if (typeof icon !== 'string') return false;
  if (icon.startsWith('https://')) return true;
  const b64 = DATA_ICON.exec(icon)?.[1];
  if (b64 === undefined) return false;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding <= ICON_MAX_BYTES;
}

/** Картинка товара в рамке, как есть, с обрезкой по центру. Нет, негодная, битая или 3 с без ответа: значок сумки. */
function art(icon?: string): HTMLElement {
  const box = h('span', { class: 'art' });
  const bag = (): void => box.replaceChildren(svg(ICON_ITEM));
  if (!isIcon(icon)) {
    bag();
    return box;
  }
  const img = h('img', { src: icon, alt: '', decoding: 'async' });
  const timer = setTimeout(() => {
    if (!img.complete || img.naturalWidth === 0) bag();
  }, ICON_TIMEOUT_MS);
  img.addEventListener('load', () => clearTimeout(timer), { once: true });
  img.addEventListener('error', () => (clearTimeout(timer), bag()), { once: true });
  box.append(img);
  return box;
}

function methodMark(method: PayMethod): Element {
  return svg(method === 'sbp' ? SBP_MARK : MIR_MARK, method === 'sbp' ? 'sbp-mark' : 'mir-mark');
}

/** Логотип банка, без картинки кружок с первой буквой. */
export function bankLogo(bank: Bank, lazy = false): HTMLElement {
  if (bank.logo) return h('span', { class: 'bank-logo', 'aria-hidden': 'true' }, h('img', { src: bank.logo, alt: '', decoding: 'async', loading: lazy && 'lazy' }));
  const letter = [...bank.name].find((ch) => /[\p{L}\p{N}]/u.test(ch))?.toUpperCase();
  return h('span', { class: 'bank-logo letter', 'aria-hidden': 'true' }, letter);
}

export function closeButton(t: Texts, actions: Actions): HTMLElement {
  const close = h('button', { type: 'button', class: 'icon-button', 'aria-label': t.close }, svg(ICON_CLOSE));
  close.addEventListener('click', () => actions.close());
  return close;
}

function screen(t: Texts, actions: Actions, line: HTMLElement, foot: HTMLElement): HTMLElement {
  line.dataset.stagger = '0';
  foot.dataset.stagger = '1';
  return h('div', { class: 'view' }, closeButton(t, actions), h('div', { class: 'body', 'data-drag': true }, line), foot);
}

function noticeLine(mark: HTMLElement, title: string, note: string): HTMLElement {
  return h('div', { class: 'line line-start', role: 'status' }, mark, h('div', { class: 'copy' }, h('p', { class: 'title' }, title), h('p', { class: 'note' }, note)));
}

/** Пусто, когда выбирать не из чего: способ один. */
function pickerKey(view: FlowView): string {
  return view.methods.length < 2 ? '' : view.methods.join(',');
}

function methods(view: FlowView, t: Texts, actions: Actions): HTMLElement {
  const order = view.methods;
  const group = h('div', { class: 'methods', role: 'radiogroup', 'aria-label': t.methods, 'data-stagger': 1, 'data-pos': order.indexOf(view.method) });
  group.append(h('div', { class: 'thumb', 'aria-hidden': 'true' }));
  for (const m of order) {
    const row = h('button', { type: 'button', role: 'radio', class: 'method', 'aria-checked': String(view.method === m) }, methodMark(m), t[m]);
    row.addEventListener('click', () => {
      for (const r of group.querySelectorAll('[role=radio]')) r.setAttribute('aria-checked', String(r === row));
      group.dataset.pos = String(order.indexOf(m));
      actions.setMethod(m);
    });
    group.append(row);
  }
  return group;
}

function setPayButton(pay: HTMLButtonElement, view: FlowView, t: Texts): void {
  const busy = view.busy || view.screen === 'opening';
  pay.textContent = view.amountRub === null ? t.pay : `${t.pay} ${formatRub(view.amountRub, t)}`;
  pay.disabled = busy;
  if (busy) pay.setAttribute('aria-busy', 'true');
  else pay.removeAttribute('aria-busy');
}

export function updatePick(el: HTMLElement, view: FlowView, t: Texts): boolean {
  const pay = el.querySelector<HTMLButtonElement>('.pay');
  if (!pay || el.dataset.methods !== pickerKey(view)) return false;
  setPayButton(pay, view, t);
  return true;
}

function pick(view: FlowView, product: ProductDisplay, t: Texts, actions: Actions): HTMLElement {
  const text = h('span', { class: 'product-text' }, h('span', { class: 'product-name' }, product.title), product.description && h('span', { class: 'about' }, product.description));
  const pay = h('button', { type: 'button', class: 'primary pay', 'data-stagger': 2 });
  setPayButton(pay, view, t);
  pay.addEventListener('click', () => actions.pay());
  const key = pickerKey(view);
  const stack = h('div', { class: 'stack' }, h('div', { class: 'product', 'data-stagger': 0 }, art(product.icon), text), key !== '' && methods(view, t, actions));
  return h('div', { class: 'view', 'data-methods': key }, closeButton(t, actions), h('div', { class: 'body', 'data-drag': true }, stack), pay);
}

function waiting(view: FlowView, t: Texts, actions: Actions): HTMLElement {
  const { bank } = view;
  const mark = h('span', { class: 'wait', 'aria-hidden': 'true' }, h('span', { class: 'ring' }), bank ? bankLogo(bank) : methodMark(view.method));
  const line = h('div', { class: 'line', role: 'status' }, mark, h('p', { class: 'text' }, view.returned ? t.confirming : bank ? t.waitingBank(bank.short) : t.waiting));
  const reopen = button('primary', bank ? t.reopenBank(bank.short) : t.reopen, actions.reopen);
  return screen(t, actions, line, h('div', { class: 'actions' }, reopen, button('secondary', t.otherWay, actions.back)));
}

function letters(text: string): HTMLElement {
  const line = h('span', { class: 'letters', 'aria-label': text });
  titleLetters(text).forEach((ch, i) => {
    const l = h('span', { 'aria-hidden': 'true' }, ch === ' ' ? '\u00a0' : ch);
    l.style.setProperty('--i', String(i));
    line.append(l);
  });
  return line;
}

/** Успех без кнопки: картинка в кольце, «Оплачено» по буквам и название товара; окно само закрывается через 2 с. */
function success(product: ProductDisplay, t: Texts, actions: Actions): HTMLElement {
  const sparks = h('span', { class: 'sparks' });
  for (let i = 0; i < 10; i++) sparks.append(h('span'));
  const mark = h(
    'span',
    { class: 'burst', 'aria-hidden': 'true' },
    svg(SUCCESS_RING, 'burst-ring'),
    h('span', { class: 'burst-wave' }),
    sparks,
    art(product.icon),
    h('span', { class: 'burst-badge' }, svg(ICON_CHECK)),
  );
  const line = h('div', { class: 'success', role: 'status' }, mark, h('p', { class: 'success-title' }, letters(t.paid)), h('p', { class: 'success-note' }, product.title));
  line.dataset.stagger = '0';
  const view = h('div', { class: 'view', 'data-short': true }, h('div', { class: 'body' }, line));
  setTimeout(() => {
    if (view.isConnected) actions.close();
  }, SUCCESS_HOLD_MS);
  return view;
}

/** Экраны банков в banks.ts. */
export function renderScreen(name: Exclude<Screen, 'banks' | 'banks-all'>, view: FlowView, product: ProductDisplay, t: Texts, actions: Actions): HTMLElement {
  const neutral = (icon: string): HTMLElement => h('span', { class: 'mark neutral' }, svg(icon));
  switch (name) {
    case 'pick':
    case 'opening':
      return pick(view, product, t, actions);
    case 'waiting':
      return waiting(view, t, actions);
    case 'blocked':
      return screen(t, actions, noticeLine(neutral(ICON_FAIL), t.blockedTitle, t.blockedNote), button('primary', t.openPayment, actions.reopen));
    case 'success':
      return success(product, t, actions);
    case 'closed': {
      const mark = h('span', { class: 'wait done failed shake', 'aria-hidden': 'true' }, svg(DONE_RING, 'done-ring'), art(product.icon), h('span', { class: 'badge bad' }, svg(ICON_FAIL)));
      return screen(t, actions, noticeLine(mark, t.closedTitle, t.closedNote), button('primary', t.tryAgain, actions.retry));
    }
    case 'timeout':
      return screen(t, actions, noticeLine(neutral(ICON_FAIL), t.timeoutTitle, t.timeoutNote), button('secondary', t.backToGame, actions.close));
    case 'offline':
      return screen(t, actions, noticeLine(neutral(ICON_OFFLINE), t.offlineTitle, t.offlineNote), button('primary', t.retry, actions.retry));
    case 'unavailable':
      return screen(t, actions, noticeLine(neutral(ICON_FAIL), t.unavailableTitle, t.reasons[view.reason] ?? t.reasonFallback), button('secondary', t.backToGame, actions.close));
  }
}
