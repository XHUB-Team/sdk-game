import type { FlowView } from './flow.js';
import type { Texts } from './texts.js';
import type { Bank } from './types.js';
import { bankLogo, closeButton, h, svg, type Actions } from './views.js';

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"';
const ICON_BACK = `<svg viewBox="0 0 24 24" ${STROKE}><path d="M15 5l-7 7 7 7"/></svg>`;
const ICON_SEARCH = `<svg viewBox="0 0 24 24" ${STROKE}><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>`;
const ICON_MORE = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg>';

const QUICK = 4;
/** Столько строк списка видно сразу, их логотипы не ждут прокрутки. */
const VISIBLE_ROWS = 14;
const LAST_BANK = 'xhub:bank';

/** Банк прошлого раза. Хранилище бывает закрыто: тогда банк просто не запомнится. */
export function lastBank(banks: readonly Bank[]): Bank | null {
  try {
    const id = localStorage.getItem(LAST_BANK);
    return banks.find((b) => b.id === id) ?? null;
  } catch {
    return null;
  }
}

export function rememberBank(bank: Bank | null): void {
  try {
    if (bank) localStorage.setItem(LAST_BANK, bank.id);
    else localStorage.removeItem(LAST_BANK);
  } catch {
  }
}

function bankButton(cls: string, bank: Bank, name: string, lazy: boolean, actions: Actions): HTMLButtonElement {
  const b = h('button', { type: 'button', class: cls, 'data-bank': bank.id }, bankLogo(bank, lazy), h('span', { class: 'bank-name' }, name));
  b.addEventListener('click', () => actions.pickBank(bank));
  return b;
}

/** Ряд банков: прошлый первым, дальше начало списка, пятой плиткой весь список. */
function quick(view: FlowView, banks: readonly Bank[], t: Texts, actions: Actions): HTMLElement {
  const last = lastBank(banks);
  const shown = [...(last ? [last] : []), ...banks.filter((b) => b !== last)].slice(0, QUICK);
  const more = h('button', { type: 'button', class: 'tile' }, h('span', { class: 'more' }, svg(ICON_MORE)), h('span', { class: 'bank-name' }, t.otherBank));
  more.addEventListener('click', () => actions.allBanks());
  const tiles = h('div', { class: 'tiles', role: 'group', 'aria-label': t.banks, 'data-stagger': 1 }, ...shown.map((b) => bankButton('tile', b, b.short, false, actions)), more);
  const title = view.bankMissing ? h('p', { class: 'banks-title missing', role: 'alert' }, t.bankMissing) : h('p', { class: 'banks-title' }, t.chooseBank);
  const back = h('button', { type: 'button', class: 'secondary', 'data-stagger': 2 }, t.back);
  back.addEventListener('click', () => actions.back());
  return h('div', { class: 'view' }, closeButton(t, actions), h('div', { class: 'body', 'data-drag': true }, h('div', { class: 'banks' }, title, tiles)), back);
}

const key = (name: string): string => name.toLowerCase().replaceAll('ё', 'е');

/** Все банки с поиском. Поиск прячет строки на месте: поле не теряет фокус и клавиатуру. */
function all(banks: readonly Bank[], t: Texts, actions: Actions): HTMLElement {
  const back = h('button', { type: 'button', class: 'back', 'aria-label': t.backToBanks }, svg(ICON_BACK));
  back.addEventListener('click', () => actions.back());
  const search = h('input', { class: 'search', type: 'search', placeholder: t.findBank, 'aria-label': t.findBank, autocomplete: 'off', enterkeyhint: 'search' });
  const rows = banks.map((bank, i) => ({ li: h('li', {}, bankButton('bank-row', bank, bank.name, i >= VISIBLE_ROWS, actions)), key: key(bank.name) }));
  const empty = h('li', { class: 'no-bank', hidden: true, role: 'status' }, t.noBank);
  search.addEventListener('input', () => {
    const asked = key(search.value.trim());
    for (const row of rows) row.li.hidden = !row.key.includes(asked);
    empty.hidden = rows.some((row) => !row.li.hidden);
  });
  return h(
    'div',
    { class: 'view all-banks', 'data-tall': true },
    closeButton(t, actions),
    h('div', { class: 'search-row', 'data-drag': true }, back, h('div', { class: 'search-box' }, svg(ICON_SEARCH), search)),
    h('ul', { class: 'bank-list', 'aria-label': t.banks }, ...rows.map((row) => row.li), empty),
  );
}

export function renderBanks(view: FlowView, banks: readonly Bank[], t: Texts, actions: Actions): HTMLElement {
  const el = view.screen === 'banks' ? quick(view, banks, t, actions) : all(banks, t, actions);
  el.dataset.screen = view.screen;
  updateBanks(el, view);
  return el;
}

/** Нажатый банк занят, остальные ждут. Экран остаётся на месте: прокрутка и поиск не сбрасываются. */
export function updateBanks(el: HTMLElement, view: FlowView): boolean {
  if (el.dataset.screen !== view.screen) return false;
  for (const b of el.querySelectorAll<HTMLButtonElement>('button:not(.icon-button)')) {
    b.disabled = view.busy;
    b.toggleAttribute('data-busy', view.busy && b.dataset.bank === view.bank?.id);
  }
  return true;
}
