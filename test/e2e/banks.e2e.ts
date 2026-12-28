import { expect, test, type Page } from '@playwright/test';
import { SBP_LINK, host, openSheet, say, setHost } from './game.js';

test.use({ locale: 'ru-RU', viewport: { width: 390, height: 844 }, hasTouch: true });

const SBER = SBP_LINK.replace('https:', 'bank100000000111:');
const pay = (page: Page) => page.getByRole('button', { name: /Оплатить/ });

async function toBanks(page: Page): Promise<void> {
  await expect(pay(page)).toBeEnabled();
  await pay(page).click();
  await expect(page.getByText('Выберите банк')).toBeVisible();
}

test.beforeEach(async ({ page }, info) => openSheet(page, info.testId));

test('a tap on a bank opens its application and nothing else', async ({ page }) => {
  await setHost(page, { delay: 400 });
  await toBanks(page);
  await expect(page.locator('.tile')).toHaveText(['Сбер', 'Т-Банк', 'ВТБ', 'Альфа', 'Другой банк']);
  await expect.poll(() => page.locator('.tile img').evaluateAll((all) => all.map((el) => (el as HTMLImageElement).naturalWidth > 0))).toEqual([true, true, true, true]);
  await page.getByRole('button', { name: 'Сбер' }).click();
  await expect(page.locator('.tile[data-busy]')).toHaveText('Сбер');
  await expect(page.locator('.tile:disabled')).toHaveCount(5);
  await expect(page.getByText('Подтвердите оплату в приложении Сбер')).toBeVisible();
  expect((await host(page)).opened).toEqual([SBER]);
  await say(page, { type: 'resume' });
  await expect(page.getByText('Ждём подтверждение от банка')).toBeVisible();
  await expect(page.getByText('Подтвердите оплату')).toHaveCount(0);
  await page.getByRole('button', { name: 'Открыть Сбер ещё раз' }).click();
  expect((await host(page)).opened).toEqual([SBER, SBER]);
  expect((await host(page)).asked.filter((a) => a !== 'get')).toEqual(['create', 'pay']);
});

test('no application of the bank: the banks again with a hint, the next bank is one tap away', async ({ page }) => {
  await toBanks(page);
  await page.getByRole('button', { name: 'Т-Банк' }).click();
  await expect(page.getByText('Подтвердите оплату в приложении Т-Банк')).toBeVisible();
  await say(page, { type: 'open_failed' });
  await expect(page.getByRole('alert')).toHaveText('Приложения этого банка нет на телефоне. Выберите другой');
  await page.getByRole('button', { name: 'Сбер' }).click();
  await expect(page.getByText('Подтвердите оплату в приложении Сбер')).toBeVisible();
  expect((await host(page)).asked.filter((a) => a === 'create')).toHaveLength(1);
});

test('the next purchase starts with the usual choice and the last bank first', async ({ page }) => {
  await toBanks(page);
  await page.getByRole('button', { name: 'Альфа' }).click();
  await expect(page.getByText('Подтвердите оплату в приложении Альфа')).toBeVisible();
  await say(page, { type: 'close' });
  await expect.poll(async () => (await host(page)).result).toEqual({ status: 'pending', orderId: 'ord_1' });
  await say(page, { type: 'open', productId: 'gems_1000', display: { title: 'x', description: '' } });
  await toBanks(page);
  await expect(page.locator('.tile')).toHaveText(['Альфа', 'Сбер', 'Т-Банк', 'ВТБ', 'Другой банк']);
  expect((await host(page)).asked.filter((a) => a === 'create')).toHaveLength(2);
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['xhub:bank']);
});

test('the list of banks scrolls under the finger and does not drag the sheet away', async ({ page }) => {
  await toBanks(page);
  await page.getByRole('button', { name: 'Другой банк' }).click();
  const list = page.locator('.bank-list');
  await expect(list.locator('li:visible')).toHaveCount(193);
  await page.waitForTimeout(700);
  const cdp = await page.context().newCDPSession(page);
  const swipe = async (from: number, to: number): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: from }] });
    for (let i = 1; i <= 20; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: from + ((to - from) * i) / 20 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(600);
  };
  await swipe(700, 400);
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
  // Назад и дальше начала списка: шторка всё равно на месте.
  await swipe(330, 830);
  await swipe(330, 830);
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect((await host(page)).result).toBeUndefined();
  expect(await page.locator('.sheet').evaluate((el) => [el.style.translate, el.getBoundingClientRect().top])).toEqual(['', 844 - Math.floor(844 * 0.7)]);
});

test('the search keeps its place and its keyboard while the bank is being opened', async ({ page }) => {
  await toBanks(page);
  await page.getByRole('button', { name: 'Другой банк' }).click();
  const search = page.getByRole('searchbox', { name: 'Найти банк' });
  await search.fill('Пойдем');
  await expect(page.locator('.bank-list li:visible')).toHaveText(['КБ Пойдём!']);
  await expect(search).toBeFocused();
  await search.fill('нет такого');
  await expect(page.locator('.bank-list li:visible')).toHaveText(['Такого банка нет в списке СБП']);
  await search.fill('  втб ');
  await setHost(page, { delay: 400 });
  await page.getByRole('button', { name: 'ВТБ' }).click();
  await expect(page.locator('.bank-row[data-busy]')).toHaveText('ВТБ');
  await expect(search).toHaveValue('  втб ');
  await expect(page.getByText('Подтвердите оплату в приложении ВТБ')).toBeVisible();
});

test('back walks from the list to the tiles and to the choice', async ({ page }) => {
  await toBanks(page);
  await page.getByRole('button', { name: 'Другой банк' }).click();
  await page.getByRole('button', { name: 'Назад к банкам' }).click();
  await expect(page.getByText('Выберите банк')).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(pay(page)).toBeEnabled();
  expect((await host(page)).asked).toEqual(['create']);
});

test('the system back walks the same way and closes the sheet on the choice', async ({ page }) => {
  const back = () => page.evaluate(() => (window as unknown as { XHubSheet: { deliver(m: object): unknown } }).XHubSheet.deliver({ v: 1, type: 'back' }));
  await toBanks(page);
  await page.getByRole('button', { name: 'Другой банк' }).click();
  await expect(page.getByRole('searchbox')).toBeVisible();
  expect(await back()).toBe(true);
  await expect(page.getByText('Выберите банк')).toBeVisible();
  expect(await back()).toBe(true);
  await expect(pay(page)).toBeEnabled();
  expect((await host(page)).result).toBeUndefined();
  expect(await back()).toBe(false);
  await expect.poll(async () => (await host(page)).result).toEqual({ status: 'closed', orderId: 'ord_1' });
});

test('without a bank link the payment page opens and the wait says so', async ({ page }) => {
  await setHost(page, { sbpLink: undefined });
  await toBanks(page);
  await page.getByRole('button', { name: 'Сбер' }).click();
  await expect(page.getByText('Подтвердите оплату на странице оплаты')).toBeVisible();
  expect((await host(page)).opened).toEqual(['https://pay.x-hub.online/p/pay_1']);
});
