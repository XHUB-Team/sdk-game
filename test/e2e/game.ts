import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';

export const GAME = 'https://game.test/';
export const PAY_URL = 'https://pay.x-hub.online/p/pay_1';
export const PRODUCT = { title: '1000 самоцветов', description: 'Самоцветы на улучшения и ускорения' };
export const PRODUCT_EN = { title: '1000 gems', description: 'Gems for upgrades and boosts' };

const SDK = readFileSync(new URL('../../dist/web/index.js', import.meta.url), 'utf8');

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#283040;font:16px serif">
<div id="game" style="height:100vh;display:grid;place-items:center;color:#9ab">game</div>
<script type="module">
import * as sdk from '/sdk.js';
const fake = (window.fake = { state: 'payment_pending', payUrl: '${PAY_URL}', methods: undefined, expiresAt: undefined, serverTime: undefined, createError: null, payError: null, delay: 60, createCalls: 0, paidWith: undefined, eventError: false, stepsError: false });
const order = { orderId: 'ord_1', productId: 'gems_1000', amountRub: '1490.00', state: 'new' };
const later = () => new Promise((r) => setTimeout(r, fake.delay));
const backend = {
  async createOrder(productId) {
    fake.createCalls++;
    await later();
    if (fake.createError) throw new sdk.BackendError(fake.createError);
    return { ...order, productId, methods: fake.methods };
  },
  async pay(orderId, method) {
    fake.paidWith = method;
    await later();
    if (fake.payError) throw new sdk.BackendError(fake.payError);
    return { ...order, state: 'payment_pending', paymentUrl: fake.payUrl, expiresAt: fake.expiresAt, serverTime: fake.serverTime };
  },
  async getOrder() {
    await later();
    return { ...order, state: fake.state };
  },
  steps(e) {
    (window.steps ||= []).push(e);
    if (fake.stepsError) throw new Error('game server');
  },
};
const q = new URLSearchParams(location.search);
window.sdk = sdk;
const onEvent = (e) => {
  (window.events ||= []).push(e);
  if (fake.eventError) throw new Error('game handler');
};
window.sheet = sdk.mountXHubSheet({ backend, locale: q.get('locale') || 'ru', theme: q.get('theme') || 'light', container: document.getElementById('game'), onEvent });
window.ready = true;
</script></body></html>`;

export async function serveGame(context: BrowserContext): Promise<void> {
  await context.route('https://game.test/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/sdk.js') return route.fulfill({ contentType: 'text/javascript', body: SDK });
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });
  await context.route('https://pay.x-hub.online/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>X-Hub pay</title><p>pay page</p>' }),
  );
}

export async function openGame(page: Page, query: { locale?: string; theme?: string } = {}): Promise<void> {
  await serveGame(page.context());
  await page.goto(`${GAME}?${new URLSearchParams(query)}`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
}

export async function buy(page: Page, product: typeof PRODUCT & { icon?: string } = PRODUCT): Promise<void> {
  await page.evaluate((product) => {
    const w = window as unknown as { sheet: { buy(id: string, d: unknown): Promise<unknown> }; result?: unknown };
    w.result = undefined;
    void w.sheet.buy('gems_1000', product).then((r) => (w.result = r));
  }, product);
}

export function result(page: Page): Promise<unknown> {
  return page.waitForFunction(() => (window as unknown as { result?: unknown }).result).then((h) => h.jsonValue());
}

export async function setFake(page: Page, values: Record<string, unknown>): Promise<void> {
  await page.evaluate((v) => Object.assign((window as unknown as { fake: object }).fake, v), values);
}

export async function pollNow(page: Page): Promise<void> {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

export const SBP_LINK = 'https://qr.nspk.ru/AS1?type=02&sum=149000&cur=RUB';

/** Панель Android целиком, как её собирает библиотека: скрипт, банки и CSP. Вместо приложения отвечает `host`. */
export async function openSheet(page: Page, testId: string, patch: (html: string) => string = (html) => html): Promise<void> {
  const file = `test/artifacts/sheet-${testId}.html`;
  execFileSync('node', [fileURLToPath(new URL('../../android/xhub-sdk/sheet/build.mjs', import.meta.url)), file]);
  const html = patch(readFileSync(file, 'utf8'));
  await page.route('https://sheet.test/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.addInitScript((sbpLink) => {
    type Request = { type: string; id: number; action: string; url: string };
    const order = { orderId: 'ord_1', productId: 'gems_1000', amountRub: '1490.00', state: 'new' };
    const host = { state: 'payment_pending', sbpLink, delay: 60, opened: [] as string[], asked: [] as string[], result: undefined as unknown, events: [] as object[] };
    const w = window as unknown as { host: typeof host; XHubHost: unknown; XHubSheet: { deliver(m: object): void } };
    w.host = host;
    const reply = ({ id, action }: Request): void => {
      host.asked.push(action);
      const paid = { ...order, paymentUrl: 'https://pay.x-hub.online/p/pay_1', sbpLink: host.sbpLink };
      const body = action === 'create' ? order : { ...paid, state: action === 'pay' ? 'payment_pending' : host.state };
      setTimeout(() => w.XHubSheet.deliver({ v: 1, type: 'reply', id, ok: true, status: 200, body }), host.delay);
    };
    w.XHubHost = {
      post(json: string) {
        const m = JSON.parse(json) as Request & { result?: unknown; event: object };
        if (m.type === 'request') reply(m);
        if (m.type === 'open_url') host.opened.push(m.url);
        if (m.type === 'event') host.events.push(m.event);
        if (m.type === 'closed') host.result = m.result;
      },
    };
  }, SBP_LINK);
  await page.goto('https://sheet.test/');
  await say(page, { type: 'open', productId: 'gems_1000', display: PRODUCT });
}

/** Сообщение приложения панели. */
export async function say(page: Page, message: object): Promise<void> {
  await page.evaluate((m) => (window as unknown as { XHubSheet: { deliver(m: object): void } }).XHubSheet.deliver({ v: 1, ...m }), message);
}

export function host(page: Page): Promise<{ opened: string[]; asked: string[]; events: object[]; result?: unknown }> {
  return page.evaluate(() => (window as unknown as { host: { opened: string[]; asked: string[]; events: object[]; result?: unknown } }).host);
}

export async function setHost(page: Page, values: object): Promise<void> {
  await page.evaluate((v) => Object.assign((window as unknown as { host: object }).host, v), values);
}
