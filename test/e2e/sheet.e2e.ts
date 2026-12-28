import { expect, test, type Page } from '@playwright/test';
import { PAY_URL, PRODUCT, buy, host, openGame, openSheet, pollNow, result, say, setFake, setHost } from './game.js';

test('pay opens the X-Hub page in a new tab without opener, paid ends with paid', async ({ page }) => {
  await openGame(page);
  await buy(page);
  const pay = page.getByRole('button', { name: /Оплатить 1 490/ });
  await expect(pay).toBeEnabled();
  const [tab] = await Promise.all([page.waitForEvent('popup'), pay.click()]);
  await tab.waitForURL(PAY_URL);
  expect(await tab.evaluate(() => window.opener)).toBeNull();
  await expect(page.getByText('Подтвердите оплату на странице оплаты')).toBeVisible();
  await setFake(page, { state: 'paid' });
  await pollNow(page);
  await expect(page.locator('.success-title .letters')).toHaveAttribute('aria-label', 'Оплачено');
  expect(await result(page)).toEqual({ status: 'paid', orderId: 'ord_1' });
});

test('one method from the server hides the picker', async ({ page }) => {
  await openGame(page);
  await setFake(page, { methods: ['sbp'] });
  await buy(page);
  await expect(page.getByRole('button', { name: /Оплатить 1 490/ })).toBeEnabled();
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
});

test('methods are shown in the server order', async ({ page }) => {
  await openGame(page);
  await setFake(page, { methods: ['card', 'sbp'] });
  await buy(page);
  await expect(page.getByRole('button', { name: /Оплатить 1 490/ })).toBeEnabled();
  await expect(page.getByRole('radio')).toHaveText(['Карта', 'СБП']);
  await expect(page.getByRole('radio', { name: 'Карта' })).toBeChecked();
});

test('retry after a refused payment pays with the method the picker shows', async ({ page }) => {
  await openGame(page);
  await buy(page);
  await page.getByRole('radio', { name: 'Карта' }).click();
  await page.getByRole('button', { name: /Оплатить 1 490/ }).click();
  await expect(page.getByText('Подтвердите оплату на странице оплаты')).toBeVisible();
  await setFake(page, { state: 'closed' });
  await pollNow(page);
  await page.getByRole('button', { name: 'Попробовать снова' }).click();
  const pay = page.getByRole('button', { name: /Оплатить 1 490/ });
  await expect(pay).toBeEnabled();
  await expect(page.getByRole('radio', { checked: true })).toHaveText('Карта');
  await setFake(page, { state: 'payment_pending', paidWith: undefined });
  await pay.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { fake: { paidWith?: string } }).fake.paidWith)).toBe('card');
});

test('the waiting screen leads back to the choice, on the web without banks', async ({ page }) => {
  await openGame(page);
  await buy(page);
  const pay = page.getByRole('button', { name: /Оплатить 1 490/ });
  await pay.click();
  await page.getByRole('button', { name: 'Другой банк или способ' }).click();
  await expect(pay).toBeEnabled();
  await expect(page.getByRole('radio', { name: 'СБП' })).toBeChecked();
  await setFake(page, { state: 'paid' });
  await pollNow(page);
  await expect(page.locator('.success-title')).toBeVisible();
});

test('an order with no method says payment is unavailable', async ({ page }) => {
  await openGame(page);
  await setFake(page, { methods: [] });
  await buy(page);
  await expect(page.getByText('Оплата сейчас не работает, попробуйте позже')).toBeVisible();
});

test('a second buy while the sheet is open is busy', async ({ page }) => {
  await openGame(page);
  await buy(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  const second = await page.evaluate(() =>
    (window as unknown as { sheet: { buy(id: string, d: unknown): Promise<unknown> } }).sheet.buy('other', { title: 'x', description: '' }),
  );
  expect(second).toEqual({ status: 'failed', reason: 'BUSY' });
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('bridge: a second open while the sheet is open sends no closed to the engine', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { posted: { type: string; result?: unknown }[] };
    w.posted = [];
    (window as unknown as { XHubHost: unknown }).XHubHost = { post: (json: string) => w.posted.push(JSON.parse(json)) };
  });
  await openGame(page);
  const deliver = (msg: object) =>
    page.evaluate((m) => (window as unknown as { XHubSheet: { deliver(m: object): void } }).XHubSheet.deliver(m), msg);
  const open = { v: 1, type: 'open', productId: 'gems_1000', display: { title: 'x', description: '' } };
  await deliver(open);
  await expect(page.getByRole('dialog')).toBeVisible();
  await deliver(open);
  await page.waitForTimeout(300);
  const closedBefore = await page.evaluate(() => (window as unknown as { posted: { type: string }[] }).posted.filter((m) => m.type === 'closed'));
  expect(closedBefore).toEqual([]);
  await deliver({ v: 1, type: 'close' });
  await page.waitForFunction(() => (window as unknown as { posted: { type: string }[] }).posted.some((m) => m.type === 'closed'));
  const closed = await page.evaluate(() => (window as unknown as { posted: { type: string }[] }).posted.filter((m) => m.type === 'closed'));
  expect(closed).toEqual([{ v: 1, type: 'closed', result: { status: 'closed', orderId: 'ord_1' } }]);
});

test('a blocked tab shows "open payment", its tap opens the page', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const w = window as unknown as { opened: unknown[] };
    w.opened = [];
    window.open = ((...args: unknown[]) => {
      w.opened.push(args);
      return null;
    }) as typeof window.open;
  });
  await buy(page);
  await page.getByRole('button', { name: /Оплатить 1 490/ }).click();
  const open = page.getByRole('button', { name: 'Открыть оплату' });
  await expect(open).toBeVisible();
  await open.click();
  const opened = await page.evaluate(() => (window as unknown as { opened: unknown[] }).opened);
  expect(opened).toEqual([['', '_blank'], [PAY_URL, '_blank', 'noopener']]);
  await expect(page.getByText('Подтвердите оплату на странице оплаты')).toBeVisible();
});

test('a payment URL on a foreign host is not opened: failed BAD_PAYMENT_URL', async ({ page }) => {
  await openGame(page);
  await setFake(page, { payUrl: 'https://evil.example/p' });
  await buy(page);
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: /Оплатить/ }).click()]);
  await tab.waitForEvent('close');
  expect(tab.url()).toBe('about:blank');
  await expect(page.getByText('Оплата недоступна')).toBeVisible();
  await page.getByRole('button', { name: 'Вернуться в игру' }).click();
  expect(await result(page)).toEqual({ status: 'failed', orderId: 'ord_1', reason: 'BAD_PAYMENT_URL' });
});

test('the game is inert under the sheet and live again after it; the scrim has no backdrop filter', async ({ page }) => {
  await openGame(page);
  await buy(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => document.getElementById('game')!.inert)).toBe(true);
  const filter = await page.evaluate(() => {
    const scrim = document.querySelector('xhub-sheet')!.shadowRoot!.querySelector('.scrim')!;
    return getComputedStyle(scrim).backdropFilter;
  });
  expect(filter).toBe('none');
  await page.keyboard.press('Escape');
  expect(await result(page)).toEqual({ status: 'closed', orderId: 'ord_1' });
  expect(await page.evaluate(() => document.getElementById('game')!.inert)).toBe(false);
});

test('page styles do not reach into the sheet', async ({ page }) => {
  await openGame(page);
  await page.addStyleTag({ content: 'button, p, span, div { color: red !important; font-size: 40px !important; }' });
  await buy(page);
  const pay = page.getByRole('button', { name: /Оплатить/ });
  await expect(pay).toBeVisible();
  expect(await pay.evaluate((b) => getComputedStyle(b).fontSize)).toBe('16px');
});

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function payAndSettle(page: Page, state: 'paid' | 'closed'): Promise<void> {
  const pay = page.getByRole('button', { name: /Оплатить/ });
  await expect(pay).toBeEnabled();
  const popup = page.waitForEvent('popup');
  await pay.click();
  await (await popup).close();
  await setFake(page, { state });
  await pollNow(page);
}

async function reachSuccess(page: Page, product = PRODUCT): Promise<void> {
  await buy(page, product);
  await payAndSettle(page, 'paid');
  await expect(page.locator('.success-title')).toBeVisible();
}

const answered = (page: Page): Promise<unknown> => page.evaluate(() => (window as unknown as { result?: unknown }).result);

test('the product image is in the header, on success and on refusal', async ({ page }) => {
  const loaded = async (selector: string): Promise<void> => {
    const img = page.locator(selector);
    await expect(img).toHaveCount(1);
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  };
  await openGame(page);
  await buy(page, { ...PRODUCT, icon: PIXEL });
  await loaded('.product .art img');
  await payAndSettle(page, 'closed');
  await loaded('.slot > .view:not([data-leaving]) .wait .art img');
  await page.getByRole('button', { name: 'Попробовать снова' }).click();
  await setFake(page, { state: 'payment_pending' });
  await payAndSettle(page, 'paid');
  await loaded('.burst .art img');
});

test('a broken foreign or silent image falls back to the bag', async ({ page }) => {
  await openGame(page);
  await page.context().route('https://invalid.invalid/**', (route) => route.abort());
  await page.context().route('https://silent.test/**', () => {});
  for (const icon of ['https://invalid.invalid/gem.png', 'http://game.test/x.png', 'javascript:1', 'https://silent.test/gem.png']) {
    await buy(page, { ...PRODUCT, icon });
    await expect(page.locator('.product .art img'), icon).toHaveCount(0, { timeout: 6_000 });
    await expect(page.locator('.product .art svg'), icon).toHaveCount(1);
    await page.keyboard.press('Escape');
    await result(page);
  }
});

test('the success screen has no button and closes itself', async ({ page }) => {
  await openGame(page);
  await reachSuccess(page);
  await expect(page.locator('.slot > .view:not([data-leaving]) button')).toHaveCount(0);
  // Окно стоит ниже выбора: 160 px против 188 px на экране без выреза.
  await expect.poll(() => page.locator('.slot').evaluate((el) => el.getBoundingClientRect().height)).toBe(160);
  await page.waitForTimeout(1_000);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await answered(page)).toBeUndefined();
  expect(await result(page)).toEqual({ status: 'paid', orderId: 'ord_1' });
});

test('a tap outside the success screen closes it once', async ({ page }) => {
  await openGame(page);
  await reachSuccess(page);
  await page.mouse.click(10, 10);
  expect(await result(page)).toEqual({ status: 'paid', orderId: 'ord_1' });
  await buy(page);
  await page.waitForTimeout(2_500);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await answered(page)).toBeUndefined();
});

test('with reduced motion the closing success screen stays where it was', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGame(page);
  await reachSuccess(page);
  const [before, after] = await page.locator('.sheet').evaluate((sheet) => {
    const top = sheet.getBoundingClientRect().top;
    (sheet.getRootNode() as ShadowRoot).querySelector<HTMLElement>('.scrim')!.click();
    return [top, sheet.getBoundingClientRect().top];
  });
  expect(after).toBe(before);
});

test('a two-line title fits the success screen at 320', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openGame(page);
  await reachSuccess(page, { title: 'Большой набор самоцветов и ускорений на неделю', description: '' });
  await page.waitForTimeout(700);
  const box = (selector: string) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
  const slot = await box('.slot');
  const note = await box('.success-note');
  expect(note.height, 'the title takes two lines').toBeGreaterThan(30);
  expect(note.bottom).toBeLessThanOrEqual(slot.bottom);
  expect((await box('.burst')).top).toBeGreaterThanOrEqual(slot.top);
});

const PAYMENT = 'https://pay.x-hub.online/p/11111111-2222-3333-4444-555555555555';

test('the step beacons go to the payment origin and events reach the game', async ({ page }) => {
  await openGame(page);
  await setFake(page, { payUrl: PAYMENT });
  await page.evaluate(() => {
    const w = window as unknown as {
      sheet: { buy(id: string, d: object): Promise<unknown> };
      beacons: string[];
      events: unknown[];
      atAnswer?: unknown[];
    };
    w.beacons = [];
    navigator.sendBeacon = (url) => w.beacons.push(String(url)) > 0;
    void w.sheet.buy('gems_1000', { title: 't', description: '' }).then(() => (w.atAnswer = [...w.events]));
  });
  await page.getByRole('radio', { name: 'Карта' }).click();
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: /Оплатить/ }).click();
  // Возвращаться есть из чего, только когда ссылка уже открыта.
  await expect(page.getByText('Подтвердите оплату на странице оплаты')).toBeVisible();
  await (await popup).close();
  await setFake(page, { state: 'paid' });
  await pollNow(page);
  const atAnswer = await page.waitForFunction(() => (window as unknown as { atAnswer?: unknown[] }).atAnswer).then((h) => h.jsonValue());

  expect(await page.evaluate(() => (window as unknown as { beacons: string[] }).beacons)).toEqual([
    `${PAYMENT}/step?s=sdk&e=link_opened`,
    `${PAYMENT}/step?s=sdk&e=returned`,
    `${PAYMENT}/step?s=sdk&e=closed&sc=success`,
  ]);
  const at = expect.any(Number);
  const { attemptId } = atAnswer![0] as { attemptId: string };
  expect(attemptId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const of = (type: string, more: object = {}) => ({ type, productId: 'gems_1000', attemptId, orderId: 'ord_1', at, ...more });
  // Все шаги у игры раньше ответа buy.
  expect(atAnswer).toEqual([
    { type: 'sheet_opened', productId: 'gems_1000', attemptId, at },
    of('order_shown'),
    of('method_chosen', { method: 'card' }),
    of('pay_started', { method: 'card' }),
    of('link_opened', { method: 'card' }),
    of('returned'),
    of('paid'),
    of('closed', { screen: 'success' }),
  ]);
  expect(await page.evaluate(() => (window as unknown as { steps: unknown[] }).steps), 'the game server gets the same steps').toEqual(atAnswer);
});

test('every purchase is a new attempt', async ({ page }) => {
  await openGame(page);
  for (let i = 0; i < 2; i++) {
    await buy(page);
    await expect(page.getByRole('button', { name: /Оплатить/ })).toBeEnabled();
    await page.keyboard.press('Escape');
    await result(page);
  }
  const steps = await page.evaluate(() => (window as unknown as { steps: { type: string; attemptId: string }[] }).steps);
  expect(steps.map((s) => s.type)).toEqual(['sheet_opened', 'order_shown', 'closed', 'sheet_opened', 'order_shown', 'closed']);
  const [first, second] = [steps.slice(0, 3), steps.slice(3)].map((part) => new Set(part.map((s) => s.attemptId)));
  expect([first!.size, second!.size]).toEqual([1, 1]);
  expect([...first!]).not.toEqual([...second!]);
});

test('an engine that brings a purchase back goes on with its attempt', async ({ page }, info) => {
  const attemptId = '3f2b8c1e-5d47-4a90-8e6b-0c9d7a1f2e34';
  await openSheet(page, info.testId);
  await expect.poll(async () => (await host(page)).events.length).toBe(2);
  const fresh = (await host(page)).events;
  expect(fresh).toEqual([expect.objectContaining({ type: 'sheet_opened' }), expect.objectContaining({ type: 'order_shown' })]);
  await say(page, { type: 'close' });
  await expect.poll(async () => (await host(page)).result).toBeTruthy();
  await say(page, { type: 'open', productId: 'gems_1000', display: PRODUCT, orderId: 'ord_1', attemptId });
  await expect.poll(async () => (await host(page)).events.length).toBe(4);
  expect((await host(page)).events[3]).toMatchObject({ type: 'returned', orderId: 'ord_1', attemptId });
});

test('a purchase paid while the game was dead reports the return before the payment', async ({ page }, info) => {
  const attemptId = '3f2b8c1e-5d47-4a90-8e6b-0c9d7a1f2e34';
  await openSheet(page, info.testId);
  await say(page, { type: 'close' });
  await expect.poll(async () => (await host(page)).result).toBeTruthy();
  const before = (await host(page)).events.length;
  await setHost(page, { state: 'delivered' });
  await say(page, { type: 'open', productId: 'gems_1000', display: PRODUCT, orderId: 'ord_1', attemptId });
  await expect.poll(async () => (await host(page)).events.slice(before)).toMatchObject([
    { type: 'returned', orderId: 'ord_1', attemptId },
    { type: 'paid', orderId: 'ord_1', attemptId },
  ]);
});

test('an engine that kept no attempt gets a new one and no second sheet_opened', async ({ page }, info) => {
  await openSheet(page, info.testId);
  await say(page, { type: 'close' });
  await expect.poll(async () => (await host(page)).result).toBeTruthy();
  const before = (await host(page)).events.length;
  await say(page, { type: 'open', productId: 'gems_1000', display: PRODUCT, orderId: 'ord_1' });
  await expect.poll(async () => (await host(page)).events.length).toBe(before + 1);
  expect((await host(page)).events.at(-1)).toMatchObject({ type: 'returned', attemptId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
});

test('a throwing onEvent and a refused beacon do not break the window', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openGame(page);
  await setFake(page, { payUrl: PAYMENT, eventError: true, stepsError: true });
  await page.evaluate(() => {
    navigator.sendBeacon = () => {
      throw new Error('refused by the page policy');
    };
  });
  await reachSuccess(page);
  expect(await result(page)).toEqual({ status: 'paid', orderId: 'ord_1' });
  expect(errors).toContain('game handler');
  expect(errors).toContain('game server');
  expect(errors).not.toContain('refused by the page policy');
});
