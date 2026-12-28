import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { host, openSheet } from './game.js';

test.use({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true });

function olderEngine(html: string): string {
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
  const old = script
    .replaceAll('round(down', 'xround(down')
    .replace(/\b(70|1)dvh/g, '$1xdvh')
    .replace(/([;{\s])mask:/g, '$1xmask:')
    .replace('@media (hover: hover)', '.sheet { translate: none !important; } @media (hover: hover)');
  const hash = (code: string): string => createHash('sha256').update(code).digest('base64');
  return html.replace(script, () => old).replace(hash(script), hash(old));
}

async function forget(page: Page, property: string): Promise<void> {
  await page.addInitScript((unknown) => {
    const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
    CSS.supports = ((...args: string[]) => args[0] !== unknown && supports(...args)) as typeof CSS.supports;
  }, property);
}

const height = (page: Page, selector: string): Promise<number> => page.locator(selector).evaluate((el) => el.getBoundingClientRect().height);
const top = (page: Page): Promise<number> => page.locator('.sheet').evaluate((el) => el.getBoundingClientRect().top);

async function drag(page: Page, distance: number): Promise<void> {
  const grip = (await page.locator('.grip').boundingBox())!;
  const at = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y + distance, { steps: 5 });
}

test('an older engine draws the sheet at the same heights', async ({ page }, info) => {
  await forget(page, 'translate');
  await openSheet(page, info.testId, olderEngine);
  const pay = page.getByRole('button', { name: /Оплатить/ });
  await expect(pay).toBeEnabled();
  await expect.poll(() => height(page, '.slot')).toBe(188);
  expect(Math.abs((await height(page, '.sheet')) - 844 * 0.7)).toBeLessThan(1);
  await pay.click();
  await page.getByRole('button', { name: 'Другой банк' }).click();
  await expect.poll(async () => Math.abs((await height(page, '.slot')) - 844 * 0.7)).toBeLessThan(1);
  await page.getByRole('button', { name: 'Назад к банкам' }).click();
  await page.getByRole('button', { name: 'Сбер' }).click();
  await expect(page.locator('.ring')).toBeVisible();
  expect(await page.locator('.ring').evaluate((el) => getComputedStyle(el).webkitMaskImage)).toContain('radial-gradient');
});

test('an older engine still lets the finger drag the sheet and swipe it away', async ({ page }, info) => {
  await forget(page, 'translate');
  await openSheet(page, info.testId, olderEngine);
  await expect(page.getByRole('button', { name: /Оплатить/ })).toBeEnabled();
  await page.waitForTimeout(600);
  const rest = await top(page);
  await drag(page, 30);
  expect((await top(page)) - rest).toBeCloseTo(30, 0);
  await page.waitForTimeout(200);
  await page.mouse.up();
  await expect.poll(() => top(page)).toBeCloseTo(rest, 0);
  await drag(page, 160);
  await page.mouse.up();
  await expect.poll(async () => (await host(page)).result).toEqual({ status: 'closed', orderId: 'ord_1' });
});

test('a WebView below the floor answers WEBVIEW_OUTDATED', async ({ page }, info) => {
  await forget(page, 'inset');
  await page.addInitScript(() => Object.assign(window, { XHubSheet: { deliver() {} } }));
  await openSheet(page, info.testId);
  await expect.poll(async () => (await host(page)).result).toEqual({ status: 'failed', reason: 'WEBVIEW_OUTDATED' });
  await expect(page.locator('xhub-sheet')).toHaveCount(0);
});
