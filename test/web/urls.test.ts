import { describe, expect, it } from 'vitest';
import { bankLink, isAllowedPaymentUrl, stepUrl } from '../../src/web/urls.js';

describe('isAllowedPaymentUrl', () => {
  it.each([
    'https://pay.x-hub.online/p/pay_1',
    'https://api.x-hub.online/p/pay_1',
    'https://api2.x-hub.online/p/pay_1',
    'https://api3.x-hub.online/p/pay_1',
    'https://app.x-hub.online/sandbox/pay/pay_1',
    'https://qr.nspk.ru/AD10006M8KH2OQ5T8K1Q9ARB4PAQ6R3S?type=02&sum=17000&cur=RUB',
    'https://web.qr.nspk.ru/AD10006M8KH2OQ5T8K1Q9ARB4PAQ6R3S',
  ])('accepts %s', (url) => {
    expect(isAllowedPaymentUrl(url)).toBe(true);
  });

  it.each([
    'http://pay.x-hub.online/p/pay_1',
    'https://evil.example/p/pay_1',
    'https://pay.x-hub.online.evil.example/p',
    'https://x-hub.online.evil.example/p',
    'https://pay.x-hub.online:8443/p/pay_1',
    'https://user:pass@pay.x-hub.online/p/pay_1',
    'javascript:alert(1)',
    'bank100000000111://qr.nspk.ru/AD1',
    '',
    'not a url',
  ])('refuses %s', (url) => {
    expect(isAllowedPaymentUrl(url)).toBe(false);
  });

  it('accepts an extra origin exactly, not its look-alikes', () => {
    const extra = ['https://pay.example.com'];
    expect(isAllowedPaymentUrl('https://pay.example.com/x', extra)).toBe(true);
    expect(isAllowedPaymentUrl('https://pay.example.com.evil.example/x', extra)).toBe(false);
    expect(isAllowedPaymentUrl('http://pay.example.com/x', extra)).toBe(false);
  });
});

describe('bankLink', () => {
  const sber = { schema: 'bank100000000111' };
  const link = 'https://qr.nspk.ru/AD10006M8KH2OQ5T8K1Q9ARB4PAQ6R3S?type=02&sum=17000&cur=RUB';

  it('bank link is built only from an NSPK link', () => {
    expect(bankLink(sber, link)).toBe('bank100000000111://qr.nspk.ru/AD10006M8KH2OQ5T8K1Q9ARB4PAQ6R3S?type=02&sum=17000&cur=RUB');
    for (const bad of [
      undefined,
      '',
      'https://evil.example/AD1',
      'https://qr.nspk.ru.evil.example/AD1',
      'http://qr.nspk.ru/AD1',
      'https://web.qr.nspk.ru/AD1',
      'https://qr.nspk.ru/AD 1',
      'https://qr.nspk.ru/AD1/../x',
      'https://qr.nspk.ru/AD1?a=<b>',
      'https://qr.nspk.ru/AD1#x',
      'https://u:p@qr.nspk.ru/AD1',
      'javascript:1',
      'intent://qr.nspk.ru/AD1',
      `${link}\n`,
    ]) {
      expect(bankLink(sber, bad), String(bad)).toBeNull();
    }
    for (const schema of ['javascript', 'bank1', 'bank1000000001111', 'https', 'xbank100000000111']) expect(bankLink({ schema }, link), schema).toBeNull();
  });
});

describe('stepUrl', () => {
  const ID = '11111111-2222-3333-4444-555555555555';
  const BANK = 'https://qr.nspk.ru/AS1';

  it('stepUrl builds the step address and nothing without a payment id', () => {
    for (const path of ['p', 'sandbox', 'r']) {
      expect(stepUrl({ paymentUrl: `https://api.x-hub.online/${path}/${ID}` }, 'link_opened', undefined), path).toBe(
        `https://api.x-hub.online/p/${ID}/step?s=sdk&e=link_opened`,
      );
    }
    expect(stepUrl({ paymentUrl: BANK, paymentId: `pay_${ID}` }, 'returned', undefined)).toBe(`https://pay.x-hub.online/p/${ID}/step?s=sdk&e=returned`);
    expect(stepUrl({ paymentUrl: BANK, paymentId: ID }, 'closed', 'success')).toBe(`https://pay.x-hub.online/p/${ID}/step?s=sdk&e=closed&sc=success`);
    expect(stepUrl({ paymentUrl: `https://pay.example.com/p/${ID}` }, 'returned', undefined, ['https://pay.example.com'])).toBe(
      `https://pay.example.com/p/${ID}/step?s=sdk&e=returned`,
    );
    expect(stepUrl({ paymentUrl: BANK }, 'returned', undefined)).toBeNull();
    expect(stepUrl({ paymentUrl: BANK, paymentId: 'pay_1' }, 'returned', undefined)).toBeNull();
    expect(stepUrl({ paymentUrl: 'https://pay.x-hub.online/p/pay_1' }, 'returned', undefined)).toBeNull();
    expect(stepUrl({ paymentUrl: `https://evil.example/p/${ID}`, paymentId: ID }, 'returned', undefined)).toBeNull();
    expect(stepUrl({ paymentId: ID }, 'closed', 'pick')).toBeNull();
    expect(stepUrl(null, 'closed', 'pick')).toBeNull();
  });
});
