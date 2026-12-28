const PAYMENT_HOSTS = [
  'pay.x-hub.online',
  'api.x-hub.online',
  'api2.x-hub.online',
  'api3.x-hub.online',
  'app.x-hub.online',
  'qr.nspk.ru',
  'web.qr.nspk.ru',
];

const PAYMENT_PATH = /^\/(?:p|sandbox|r)\/([^/]+)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NSPK_LINK = /^https:\/\/qr\.nspk\.ru\/[A-Za-z0-9]{1,64}(\?[A-Za-z0-9=&._-]*)?$/;
const BANK_SCHEMA = /^bank\d{12}$/;

/** Ссылка в приложение банка: <схема банка>://qr.nspk.ru/<код>. Строится только из ссылки СБП, из другой null. */
export function bankLink(bank: { schema: string }, sbpLink: string | undefined): string | null {
  if (!sbpLink || !NSPK_LINK.test(sbpLink) || !BANK_SCHEMA.test(bank.schema)) return null;
  return bank.schema + sbpLink.slice('https'.length);
}

/** Адрес шага воронки X-Hub. Нет проверенной ссылки или id платежа: null, шаг не уходит. */
export function stepUrl(
  order: { paymentUrl?: string; paymentId?: string } | null,
  step: string,
  screen: string | undefined,
  extraOrigins: readonly string[] = [],
): string | null {
  const url = order?.paymentUrl;
  if (!url || !isAllowedPaymentUrl(url, extraOrigins)) return null;
  const parsed = new URL(url);
  const inPath = PAYMENT_PATH.exec(parsed.pathname)?.[1];
  const fromPath = inPath !== undefined && UUID.test(inPath);
  const id = fromPath ? inPath : order.paymentId?.replace(/^pay_/, '');
  if (!id || !UUID.test(id)) return null;
  const origin = fromPath ? parsed.origin : `https://${PAYMENT_HOSTS[0]}`;
  return `${origin}/p/${id}/step?s=sdk&e=${step}${screen ? `&sc=${screen}` : ''}`;
}

export function isAllowedPaymentUrl(url: string, extraOrigins: readonly string[] = []): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  if (!parsed.port && PAYMENT_HOSTS.includes(parsed.hostname)) return true;
  return extraOrigins.some((origin) => {
    try {
      return new URL(origin).origin === parsed.origin;
    } catch {
      return false;
    }
  });
}
