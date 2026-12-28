<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
    <img src=".github/assets/logo-light.svg" alt="x-hub game sdk" height="64">
  </picture>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@x_hub/sdk-game"><img src="https://img.shields.io/npm/v/@x_hub/sdk-game?color=b5e61d&label=npm&logo=npm" alt="npm version"></a>
  <a href="https://github.com/XHUB-Team/sdk-game/actions/workflows/ci.yml"><img src="https://github.com/XHUB-Team/sdk-game/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/npm/types/@x_hub/sdk-game?logo=typescript&logoColor=white" alt="TypeScript types">
  <img src="https://img.shields.io/node/v/@x_hub/sdk-game?logo=node.js&logoColor=white" alt="Node version">
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@x_hub/sdk-game" alt="MIT license"></a>
</p>

# @x_hub/sdk-game

English | [Русский](README.ru.md)

X-Hub payments for games. One npm package in TypeScript with two entries, and native libraries for Android, iOS and Unity:

- `@x_hub/sdk-game/server`: your backend talks to the X-Hub API: payments, refunds, webhook check, order verdict. Keys live only here.
- `@x_hub/sdk-game/web`: the payment sheet that slides over any game and sends the player to the X-Hub payment page.
- `android/`, `ios/` and `unity/`: native Android and iOS libraries and a Unity package over them. One call (`XHubPay.buy`, in Unity `XHubPay.Buy`) opens the sheet over the game and answers once: [android/README.md](android/README.md), [ios/README.md](ios/README.md), [unity/README.md](unity/README.md).

What the SDK does: creates the payment for an order, opens the X-Hub payment page, waits for the outcome, tells your backend whether an order is paid. What it does not do: deliver goods, keep purchase history, know your products or players. Delivery is yours, and only your backend decides it.

Rules worth reading before any code: [Best practices](#best-practices). For an AI agent: [skills/xhub-game-sdk/SKILL.md](skills/xhub-game-sdk/SKILL.md).

## Install

```bash
npm i @x_hub/sdk-game
```

The package ships `dist`, `examples` and `skills`, so the examples and the agent skill named below are in `node_modules/@x_hub/sdk-game` too.

Server entry: Node 20+. Web entry: a browser or WebView (Chrome and Android WebView 87+, Safari 15.4+, Firefox 118+), no dependencies, under 30 KB gzip. Ready files of the Android library, the iOS package and the Unity package are on the [release page](https://github.com/XHUB-Team/sdk-game/releases/latest), they are not in npm.

## The path of one purchase

```
tap "Buy" -> sheet.buy -> your backend creates the order (price from your catalog)
          -> tap "Pay" -> your backend calls createPayment -> X-Hub payment page in a new tab
          -> player pays -> X-Hub webhook -> verifyWebhook + checkOrderPayment -> verdict "paid"
          -> your backend delivers the goods once -> the sheet sees the order paid -> game shows them
```

### Backend

```ts
import { checkOrderPayment, createXHubClient, verifyWebhook, XHubError, XHubWebhookError } from '@x_hub/sdk-game/server';

const xhub = createXHubClient({ apiKey: process.env.XHUB_API_KEY!, apiSecret: process.env.XHUB_API_SECRET! });

const payment = await xhub.createPayment({
  orderId: order.id,
  amountRub: order.amountRub,
  method: 'sbp',
  description: product.title,
  customer: { id: player.id, registeredAt: player.createdAt, phone: player.phone, email: player.email },
  successUrl: 'https://game.example.com/return',
  webhookUrl: 'https://game.example.com/xhub/webhook',
  extra: { ttl_minutes: 15 },
});

try {
  const { paymentId } = verifyWebhook({ rawBody, headers: req.headers, secret: process.env.XHUB_WEBHOOK_SECRET! });
  const order = paymentId ? findOrderByPaymentId(paymentId) : undefined;
  if (!order) return reply(200);
  const { verdict } = await checkOrderPayment(xhub, { paymentId: order.paymentId, orderId: order.id, amountRub: order.amountRub });
  if (verdict === 'paid') deliverOnce(order);
  reply(200);
} catch (error) {
  if (error instanceof XHubWebhookError) reply(401);
  else if (error instanceof XHubError) reply(503);
  else throw error;
}
```

What the snippet does, in order:

- `createPayment` runs in your `POST /orders/:id/pay`. The amount comes from your order, never from the game. `orderId` is sent as `external_id` and also derives the Idempotency-Key: the same `orderId` gives the same payment. The derivation is fixed for the life of the package, so a retry after an upgrade still finds the same payment. Save `payment.id`, `payment.payment_url` and `payment.expires_at` with the order. `ttl_minutes` starts the time to pay at once: without it an SBP link may be [deferred](https://docs.x-hub.online/en/payments/sbp/#sbp-deferred), `expires_at` is then 24 hours ahead and changes when the player opens the link, so the sheet would not know when the link expired.
- The webhook endpoint verifies the signature on the raw body, then reads the payment itself instead of trusting the body.
- A webhook without a `payment_id` (`paymentId` is `null`, for example a gateway status event) or for a payment that is not yours gets 200 and nothing else.
- Only the verdict `paid` delivers.
- `XHubWebhookError` means the request is not from X-Hub or is too old: 401. `XHubError` means the payment could not be read: 503, so X-Hub repeats the webhook.

`createPayment` input: `orderId`, `amountRub` (a string with two decimals), `method` (`sbp`, `card` or `sberpay`; the sheet itself offers `sbp` and `card`), `description`, `customer` (`id`, `registeredAt` as ISO-8601 with offset or `YYYY-MM-DD`, `phone` in E.164 such as `+79001234567`, `email`), `successUrl`, `webhookUrl`. Optional: `metadata` (string values) and `extra`, any other `POST /payments` field (`client_info`, `ttl_minutes`, `shop_id`, ...) sent as is. A missing or malformed field throws `XHubError` with `kind: 'input'` before any request. The description is shown to the player in the bank app.

Verdicts of `checkOrderPayment`:

| Verdict | X-Hub status | What to do |
|---|---|---|
| `paid` | `paid`, `settled`, and the payment's `external_id` and amount match the order | deliver, once per order |
| `pending` | `pending`, `processing`, `amount_mismatch`, any status the package does not know (`rawStatus` keeps it) | wait |
| `closed` | `expired`, `failed`, `cancelled` | show "not paid"; `expired` can still turn `paid` later |
| `refunded` | `refunded` | the money went back; take the goods back if your game can |
| `foreign` | the payment belongs to another order or another amount | deliver nothing, log it |

Client options: `apiKey`, `apiSecret`, `baseUrls` (default `DEFAULT_BASE_URLS`: the main address first, then the two reserve ones) and `timeoutMs` (per attempt, default 15 000). Answers keep the API field names (`amount_rub`, `external_id`); unknown fields are kept, not dropped. A `Payment` has `status` narrowed to `PAYMENT_STATUSES` or `'unknown'`; for an unknown status the original string stays in `rawStatus`.

| Method | Request | Notes |
|---|---|---|
| `createPayment(input)` | `POST /payments` | the same `orderId` returns the same payment |
| `getPayment(id)` | `GET /payments/:id` | |
| `listPayments(query)` | `GET /payments` | `page`, `perPage`, `status`, `from`, `to`, `shopId`; there is no filter by `external_id`, keep the payment id with your order |
| `getPaymentSbpLink(id)` | `GET /payments/:id/sbp-link` | string or `null`; off by default for every account, else `403 SBP_LINK_NOT_SUPPORTED` |
| `getSbpLink(id)` | `GET /payments/:id/sbp-link` | the same link checked for the order field `sbpLink`: `https://qr.nspk.ru/...` or `null`, also `null` when the link is off for the account (403); other failures throw, read it again later |
| `listPaymentMethods()` | `GET /payment-methods` | only with terminal selection enabled, else `403 METHOD_SELECTION_DISABLED` |
| `createRefund(input)` | `POST /refunds` | `refundId` (sent as `external_id`, derives the Idempotency-Key), `paymentId`, `reason` (up to 500 characters, never shown to the player), optional `amountRub` for a partial refund, otherwise the whole remainder; the same `refundId` returns the same refund request |
| `getRefund(id)` | `GET /refunds/:id` | the only place with `remaining_rub` |
| `listRefunds(query)` | `GET /refunds` | `page`, `perPage`, `status`, `paymentId`, `externalId` |
| `cancelRefund(id)` | `POST /refunds/:id/cancel` | while the request is not taken into work, else `409 CANNOT_CANCEL` |
| `sendSheetSteps(body, receivedAt)` | `POST /analytics/sheet-steps` | the steps of the sheet from your `POST /steps`, see [Steps of the sheet](#steps-of-the-sheet); 1 to 100 steps a call |
| `expireSandboxPayment(id)` | `POST /sandbox/payments/:id/expire` | sandbox only: moves a pending payment to `expired` |

`verifyWebhook({ rawBody, headers, secret, now? })` checks `X-Webhook-Signature = sha256=hex(HMAC-SHA256(secret, timestamp + "." + rawBody))` and that the timestamp is no further than 5 minutes from now either way; header names are matched without regard to case. It returns `{ webhookId, event, paymentId }`. `webhookId` is the same on every redelivery of one event: use it to drop repeats. `paymentId` is `null` for events without a payment. The event body is not a payment status: read the payment before you deliver anything.

`checkOrderPayment(client, { paymentId, orderId, amountRub })` reads the payment and returns `{ verdict, payment }`; it throws `XHubError` when the payment cannot be read, and then the webhook gets 503. `orderVerdict(payment, { orderId, amountRub })` is the same decision as a pure function over a payment you already hold.

### Game

```ts
import { httpGameBackend, mountXHubSheet } from '@x_hub/sdk-game/web';

const sheet = mountXHubSheet({
  backend: httpGameBackend({ baseUrl: 'https://game.example.com/api', getToken: () => session.token }),
  locale: 'ru',
  theme: 'light',
  container: document.getElementById('game')!,
});

const result = await sheet.buy('gems_100', { title: '100 gems', description: 'A small pouch' });
await refreshInventoryFromYourBackend();
```

`mountXHubSheet` options: `backend` (required), `locale` (`'ru'` default, or `'en'`), `theme` (`'light'` default, `'dark'`, `'auto'`), `container`, `extraOrigins` and `onEvent`. `container` is the game element (the canvas or its wrapper): the sheet takes its width and makes it `inert` while the sheet is shown; without it the sheet takes the page width. `result.status` is `'paid'`, `'pending'`, `'closed'` or `'failed'`. Always refresh the inventory from your backend afterwards: the result is not the last word on the order.

The sheet lives in its own Shadow DOM, so the game page does not reach its styles and the sheet does not leak into the page. It uses system fonts and has no dependencies. Esc, a tap on the dimmed area and a swipe down on the sheet close it. After a paid order success has no button and closes itself in 2 s; a tap on the dimmed area, Esc or a swipe on the handle closes it sooner.

The sheet shows the price from your order, not from the game. "Pay" opens the X-Hub payment page in a new tab right in the tap; the page shows a QR code on a computer and the bank list on a phone. If the browser blocks the tab, the sheet shows "Open payment". The payment URL is opened only on `https` hosts of X-Hub and NSPK (`isAllowedPaymentUrl`); add your own with `extraOrigins`. The built-in hosts are `pay.x-hub.online`, `api.x-hub.online`, `api2.x-hub.online`, `api3.x-hub.online`, `app.x-hub.online`, `qr.nspk.ru` and `web.qr.nspk.ru`; the URL must be `https` with no port and no user or password. `extraOrigins` are full origins such as `https://pay.example.com`. The sheet checks the URL before it opens it or sends `open_url` to an engine, so the engine gets a checked address.

`BuyResult`: `status` tells how the sheet ended, `orderId` is set when an order existed. `paid`: your backend saw the order paid. `pending`: a payment exists and may still arrive (the sheet was closed while waiting, the link expired, or the bank has not answered yet). `closed`: no money will come. `failed`: the sheet could not go on, `reason` says why: a `BackendError` code (`UNAUTHORIZED`, `PAYMENT_CREATE_FAILED`, `NETWORK`, ...), `NO_PAYMENT_METHODS`, `BAD_PAYMENT_URL` (the payment link is not on an allowed host), `NOT_MOUNTED` (see the bridge), `BUSY` (a sheet is already open) or `DESTROYED` (`buy` after `destroy`). `sheet.close()` closes the open sheet like the player's tap; `sheet.destroy()` removes the sheet and its listeners, and every later `buy` answers `failed` with `DESTROYED`.

`display.icon` is optional: `https` or `data:image/png|jpeg|webp;base64` up to 1 MB, shown as it is; without it the sheet draws its own bag.

Leaving the sheet means leaving the purchase: every `buy` takes a new order and starts with the usual choice, the sheet never leads back into an old payment. The old payment expires by itself; if the player pays it after all, your backend delivers that order once, like any other. While the sheet is open, "Another bank or method" leads from the waiting screen back to the choice, and the payment is still watched. Another method takes a new order; before that the sheet reads the former one once, and if it is paid, shows "Paid" instead.

`onEvent` of `mountXHubSheet` hears the steps of the sheet: `sheet_opened`, `order_shown` (the player sees the price and the methods, once per sheet), `method_chosen`, `pay_started`, `link_opened`, `returned`, `paid`, `closed` (with `screen`), each with `productId`, `attemptId`, `orderId` when there is one and `at` in ms; `method_chosen`, `pay_started` and `link_opened` also carry `method`. The steps of an SBP payment also reach X-Hub for the payment window analytics; if the payment link is a bare bank link, give its X-Hub id as `paymentId` of the order. `attemptId` is one tap on "Buy": all steps of one `buy` share it. The first method is chosen already, so `method_chosen` comes only when the player taps a method. The same steps go to your backend, see [Steps of the sheet](#steps-of-the-sheet). A bridge host may ignore the `event` message.

The sheet polls your backend every 2 s for the first 2 minutes, then every 5 s, and at once when the game tab is visible again: then every second for 30 s. While an answer is on its way it does not ask again; if the player comes back to the game and the answer is 10 s late, it asks anew. Before it gives up it asks the order once more, so a payment made while the game was in the background still counts. If the order comes back `closed` the sheet shows "not paid" but keeps polling until the deadline, and a payment that arrives in that time turns the screen to "paid". It stops asking 60 s after `expiresAt` (16 minutes without it); the answer is then `{ status: 'pending' }`, and a `closed` order with an expired link answers `pending` too. A payment can still arrive after that: check the player's open orders on your backend at the next game start or shop visit.

## Your backend for the sheet

`httpGameBackend` speaks this protocol; implement it on your backend, or pass your own object as `backend`:

```ts
import { BackendError, type GameBackend } from '@x_hub/sdk-game/web';

const backend: GameBackend = {
  async createOrder(productId) { throw new BackendError('UNKNOWN_PRODUCT'); },
  async pay(orderId, method) { throw new BackendError('ORDER_CLOSED'); },
  async getOrder(orderId) { throw new BackendError('NETWORK'); },
};
```

`method` is `sbp` or `card`. Each method returns the order described below or throws. The sheet tells failures apart only by `BackendError.code` (the codes in the table below). Any other exception counts as `NETWORK`: "no connection" and "Retry".

| Request | Answer |
|---|---|
| `POST {baseUrl}/orders` `{ "productId": "gems_100" }` | order |
| `POST {baseUrl}/orders/:orderId/pay` `{ "method": "sbp" }` | order with `paymentUrl` and `expiresAt` |
| `GET {baseUrl}/orders/:orderId` | order |
| `POST {baseUrl}/steps` `{ "sentAt": 1798459200000, "steps": [...] }` | 204, optional: see [Steps of the sheet](#steps-of-the-sheet) |

Every request carries `Authorization: Bearer <token>` from `getToken`. `method` is `sbp` or `card`. Each call has 20 s in total, the token refresh included; after that the sheet counts it as no connection.

An order is:

```json
{ "orderId": "...", "productId": "gems_100", "amountRub": "10.00", "state": "payment_pending",
  "paymentUrl": "https://...", "sbpLink": "https://qr.nspk.ru/...", "expiresAt": "2026-12-09T12:15:00Z", "serverTime": "2026-12-09T12:00:00Z" }
```

`methods` is optional: what this order can be paid with, `sbp` and `card`, in the order shown (take them from `listPaymentMethods`). One method: no picker; an empty list: payment unavailable; no field: both.

`sbpLink` is optional: the bank link of an SBP payment. With it the Android, iOS and Unity sheet opens the bank the player tapped straight in its application. Read it with `getSbpLink` right after `createPayment`, keep it with the order and answer it from `pay` and `GET`; when the read failed, answer without it and read it again on the next `pay`. Without `sbpLink` the sheet opens `paymentUrl`, so SBP goes through the X-Hub payment page. X-Hub gives the link only to accounts that have it on: ask support. A web page does not use this field.

`POST /orders` always makes a new order. `pay` comes again for the same order when the player returns or picks another bank: read its payment first, then answer the stored payment, or the paid order, not an error. Pass an address on your backend that ends with `/return` as `successUrl`: the page there opens the Android or iOS game, see [examples/node/return.html](examples/node/return.html).

`serverTime` is optional: your clock when you made the answer. With it the sheet counts how long the link lives on your clock, not on the player's device clock, which may be hours off. Without it the sheet uses the device clock at the moment the order arrived, and a link that looks expired the moment it was created is taken as a wrong device clock (the sheet then waits the 16 minutes it waits without `expiresAt`). Send it.

`state` is one of `new`, `payment_pending`, `paid`, `delivered`, `closed`, `refunded`. The sheet ends with "paid" on `paid` or `delivered`, with "not paid" on `closed` or `refunded`.

The sheet only reads your order, so `GET /orders/:orderId` has to keep it current: for an order in `payment_pending`, and for an expired one (once a minute is enough), read the payment from X-Hub with `checkOrderPayment` before you answer, deliver on `paid`, and move `state` by the verdict. A webhook may be late or never come, and the sheet asks up to once a second per open sheet, so keep the read cheap: X-Hub allows 60 reads a minute per API key for all your players together. The example does exactly this (`sync` and `paymentReads` in [examples/node](examples/node/server.ts)).

| Verdict | Order `state` |
|---|---|
| `paid` | `delivered` (or `paid` if you deliver later) |
| `pending` | unchanged, `payment_pending` |
| `closed` | `closed` |
| `refunded` | `refunded` |
| `foreign` | unchanged; log it |

A refusal is any non-2xx answer with `{ "error": "<CODE>", "message": "..." }`:

| Code | When | The sheet shows |
|---|---|---|
| `UNKNOWN_PRODUCT` | no such product | unavailable |
| `ALREADY_OWNED` | a one-time product the player has | unavailable |
| `TOO_MANY_ORDERS` | your rate limit | unavailable |
| `ORDER_CLOSED` | the order cannot be paid any more | the sheet takes a new order once by itself; refused again: not paid |
| `PAYMENT_CREATE_FAILED` | X-Hub refused the payment | unavailable |
| `PAYMENT_STATUS_UNKNOWN` | X-Hub did not answer: the payment may exist | no connection, "Retry" repeats `pay` |
| `UNAUTHORIZED` (or any 401, 403) | bad session | unavailable (through the engine bridge the 401 or 403 must reach the sheet, see the bridge) |
| any other code, 5xx, no answer | | no connection, "Retry" |

The sheet stores nothing about orders. On `GET /orders/:orderId` answer 404 to an order of another player: the sheet takes a 404 on `GET` as a closed order.

### Steps of the sheet

`httpGameBackend` and the Android and iOS libraries send every step except `paid` to `POST {baseUrl}/steps`, so that X-Hub can show you the way from "Buy" to paid. The request goes in a queue of its own and nobody waits for it: without `/steps`, or when it fails, the purchase goes on as before.

```json
{ "sentAt": 1798459200000,
  "steps": [{ "type": "pay_started", "productId": "gems_100", "attemptId": "3f2b8c1e-5d47-4a90-8e6b-0c9d7a1f2e34",
              "orderId": "...", "at": 1798459199000, "method": "card" }] }
```

`steps` has 1 to 50 steps in order, each as in `onEvent`. `at` and `sentAt` are the clock of the device: `sendSheetSteps` corrects it by the moment you received the request. Without an answer, on 429 and on 5xx the steps stay in memory and go with the next step, there is no timer; any other 4xx drops them. The last step of a closed sheet can be lost.

On your backend:

- take the request only with the player token, and answer 404 when any `orderId` in it is not an order of this player;
- check the form and answer 400: X-Hub refuses the whole batch for one wrong step;
- answer 204 at once, then send to X-Hub: `sendSheetSteps(body, receivedAt)`. Better one batch a second for all players than a request per step;
- create the payment with the same `orderId` (`createPayment` sends it as `external_id`): by it X-Hub finds that the attempt was paid;
- a failure of X-Hub is a line in your log, never an error for the player.

The example does exactly this (`stepsOf` and `stepBatches` in [examples/node](examples/node/server.ts)). Your own `GameBackend` may have an optional `steps(event)`: it is called with every step, `paid` included, and its answer is not awaited.

## Game engines: the WebView bridge

A native Android or iOS game or Unity does not need the bridge: see [android](android/README.md), [ios](ios/README.md) and [unity](unity/README.md).

In an engine WebView the player token stays in the engine. Set `window.XHubHost = { post(json) { ... } }` before `mountXHubSheet` and pass `backend: bridgeGameBackend()`. Messages carry `v: 1`.

Order of things: `window.XHubSheet` exists only after `mountXHubSheet` ran with `window.XHubHost` already set. Until then `window.XHubSheet.deliver` throws (`window.XHubSheet` is `undefined`), so the engine sends nothing (`open`, `resume`, `close`, `reply`) before the page has mounted the sheet; check `window.XHubSheet?.deliver` or let the page tell the engine it is ready. After `sheet.destroy()` the page still answers an `open` with `closed` and `{ status: 'failed', reason: 'NOT_MOUNTED' }`. `deliver` takes an object, `post` receives a string (`JSON.stringify` of the message); a string handed to `deliver` is ignored. A second `open` while the sheet is shown is ignored, no `closed` comes for it.

Engine to sheet, `window.XHubSheet.deliver(msg)`:

| Message | Meaning |
|---|---|
| `{ v: 1, type: 'open', productId, display: { title, description, icon? }, orderId?, attemptId? }` | open the sheet. With `orderId` the sheet continues that order instead of creating a new one: for an engine that was killed while the player was at the bank. Give it the `attemptId` of the first `event` of that purchase too, then the steps go on as the same attempt |
| `{ v: 1, type: 'reply', id, ok, status, body }` | answer to a `request`, within 20 s of it (later replies are dropped and the sheet already shows "no connection"; keep the engine's own HTTP timeout below that). `body` is the order, or `{ error, message }` when `ok` is false, or `null` with no answer. `status` is the HTTP status of your backend: send it, a 401 or 403 then means a bad session whatever the body says. Without `status` only `{ "error": "UNAUTHORIZED" }` does. `ok: true` with a body that is not an order counts as no connection |
| `{ v: 1, type: 'resume' }` | the player is back, in the game or from the bank page: the sheet asks at once and every second for 30 s |
| `{ v: 1, type: 'back' }` | the system Back: one step back on the bank screens, otherwise the sheet closes |
| `{ v: 1, type: 'open_failed' }` | the bank application did not open, the sheet shows the banks again. Only for an engine that opens bank applications, as the Android and iOS libraries do |
| `{ v: 1, type: 'close' }` | close the sheet |

Sheet to engine, `window.XHubHost.post(JSON.stringify(msg))`:

| Message | Meaning |
|---|---|
| `{ v: 1, type: 'request', id, action: 'create' \| 'pay' \| 'get', body }` | call your backend (`body`: `productId`, or `orderId` and `method`) and `reply` with the same `id` |
| `{ v: 1, type: 'open_url', url }` | open the payment page in the system browser. The sheet has already checked the host (built-in list and your `extraOrigins`), so no check is needed here; a second one must use the same list or it blocks your own `extraOrigins` |
| `{ v: 1, type: 'paid', orderId }` | your backend saw the order paid |
| `{ v: 1, type: 'event', event, step? }` | a step of the sheet, `event` as in `onEvent`. `step` is set when the sheet reports the step to X-Hub; the page sends it itself, so the engine may ignore the message. For the steps in X-Hub send `event` to `POST /steps` of your backend yourself, with the player token |
| `{ v: 1, type: 'closed', result }` | the sheet closed with this `BuyResult`; also the answer to an `open` after `destroy()`: `{ status: 'failed', reason: 'NOT_MOUNTED' }` |

A Unity WebGL sketch is in [examples/unity](examples/unity/README.md).

## Errors of the server entry

Every call throws `XHubError` with `kind`, `status`, `code`, `message`, `retryable` (true only for `unknown`), and `details` and `retryAfter` (seconds from `Retry-After`) when X-Hub sent them. `status` is the HTTP status, 0 when X-Hub did not answer or the package refused the call. `code` is the X-Hub `error.code`, `HTTP_<status>` when the answer has none, or a package code: `INPUT`, `NETWORK`, `TIMEOUT`, `BAD_RESPONSE` (the answer is not the expected JSON).

| `kind` | When | What to do |
|---|---|---|
| `input` | the package refused the call before the network: missing field, amount not a `"170.00"` string | fix the call |
| `auth` | 401, 403: keys, mode (`MODE_MISMATCH`), a feature off for your account | fix the keys or the account setting |
| `rejected` | 400, 404, 409, 422, `502 PROVIDER_ERROR` | do not repeat as is; for a payment, a new attempt needs a new `orderId` |
| `unknown` | 429, other 5xx, timeout, no network | the payment may exist: repeat `createPayment` with the same `orderId` and body, it returns the same payment. On 429 wait `retryAfter` |

A `409` on payments and refunds means "not a retry, an error", and `502 PROVIDER_ERROR` on payment creation repeats for the same key forever, so both are `rejected`, not `unknown`.

The client sends to `api.x-hub.online` and moves to `api2`, then `api3`, with the same request and the same Idempotency-Key only when X-Hub did not answer at all (network, timeout). An HTTP answer, even 5xx, is final for that request ([failover](https://docs.x-hub.online/en/start/failover/)). `baseUrls` replaces the list.

`verifyWebhook` throws `XHubWebhookError` (the webhook is not from X-Hub or not fresh) with `code`: `MISSING_HEADER`, `BAD_TIMESTAMP`, `STALE_TIMESTAMP` (more than 5 minutes away), `BAD_SIGNATURE`, `BAD_BODY`. Answer 401 to all of them.

## Best practices

Each rule closes a way to lose money or goods. The code for all of them is in [examples/node](examples/node/server.ts).

### The price lives on the server

The game sends a product id, never an amount. Your backend takes the amount from its own catalog and stores it with the order; `createPayment` gets it from the order. The sheet shows the amount from the order your backend returned. A price sent by the game is ignored, even if a modified client sends one.

### Keys live on the backend

`apiKey`, `apiSecret` and the webhook secret are only in your backend environment: never in the game, a WebView page, a mobile build or git. The web entry of the package does not import the server entry, and CI checks that the browser bundle has no `X-Api-Secret`.

### Goods only on the verdict `paid`, once per order

- Deliver only when `checkOrderPayment` returns `paid`: it reads the payment from X-Hub and checks the status, `external_id` and the amount against your order.
- Not on the webhook body, not on the player coming back through `successUrl`, not on the `BuyResult` of the sheet. Those are hints to check, not proof.
- Record the delivery in the order (`deliveredAt`) in the same write as the goods. A second webhook, a repeat of the same webhook or a parallel order check then finds the order delivered and does nothing.
- `foreign` means the payment is not for this order: deliver nothing and look into it.

### Webhook: 200 after the write, 503 when the payment cannot be read

- Verify on the raw body before parsing JSON (`verifyWebhook`); on `XHubWebhookError` answer 401 and do nothing.
- Answer 200 after the order and the delivery are saved, not before.
- If the payment cannot be read (`XHubError`, X-Hub not reachable), answer 503. X-Hub repeats the webhook: on 5xx, 429, timeout and network errors, 10 fast attempts over about 8.5 minutes, then a slow ladder of up to about 41 hours. A 4xx stops the repeats for most events, so never answer 4xx for a temporary trouble. Details: [webhook delivery](https://docs.x-hub.online/en/webhooks/delivery/).
- A webhook may come late, twice or not at all. Your order check (below) does not depend on it.

### On `unknown`, repeat `createPayment` with the same order

A timeout, a network error, 429 or a 5xx on `createPayment` means the payment may already exist. Keep the order as is and call `createPayment` again with the same `orderId` and the same body, including the same `method`: the Idempotency-Key comes from the `orderId`, so X-Hub returns the payment it created instead of a second one. A new `orderId` is a new payment. Tell the sheet `PAYMENT_STATUS_UNKNOWN`: it shows "Retry" and repeats `pay`.

On `rejected` (400, 404, 409, 422, `502 PROVIDER_ERROR`) the same request will fail the same way: close the order, a new attempt needs a new order.

### Late payments and the check at game start

- The sheet stops asking 60 s after the link expires and then answers `pending`. The bank can still confirm later: an `expired` payment in X-Hub can turn `paid`.
- So the game asks your backend about the player's open orders at every start and every shop visit, and your backend reads the payment of every order that waits or expired (`checkOrderPayment`) and delivers on `paid`.
- After `closed`, `pending`, `failed` or a lost connection the game shows what the backend says, not what the sheet said.

### Real phone and email of the player

`customer.phone` and `customer.email` are required by the package. Send the player's real ones whenever you have them, the same `customer.id` for the same player and the real registration date of the account (`registeredAt`), not the time of the payment. An empty string is refused by X-Hub; if a player really has no phone or email, X-Hub accepts a placeholder in the right format. Details: [customer data](https://docs.x-hub.online/en/payments/client-data/).

### Smaller rules

- Store `payment.id`, `payment_url` and `expires_at` with the order right after `createPayment` returns.
- Keep one payment per order. The sheet sends `pay` again after "Retry": answer with the stored payment when the order already has one.
- A player can only see and pay their own orders: answer a stranger's order id exactly like a missing one (404).
- Test every path in the sandbox first: `xh_test_` keys, buttons on the sandbox payment page, `expireSandboxPayment`. See [sandbox](https://docs.x-hub.online/en/start/sandbox/).

## Sandbox

Sandbox keys start with `xh_test_` and use the same address. The payment page of a sandbox payment has buttons for paid, failed and expired; `expireSandboxPayment` expires a payment from code. Webhooks come and are signed the same way as in production. Details: [X-Hub sandbox](https://docs.x-hub.online/en/start/sandbox/).

## Examples

- [examples/node](examples/node/server.ts): a backend on `node:http` with the data in a JSON file: players, orders, payment, webhook, delivery once. It also serves `examples/web`. Run from the repository root after `npm ci`, on Node 22.18 or newer (it runs the TypeScript file directly):

  ```bash
  XHUB_API_KEY=xh_test_... XHUB_API_SECRET=... XHUB_WEBHOOK_SECRET=... \
  PUBLIC_URL=https://your-public-address node examples/node/server.ts
  ```

  Variables: `XHUB_API_KEY`, `XHUB_API_SECRET` and `XHUB_WEBHOOK_SECRET` from the X-Hub cabinet (required); `PUBLIC_URL`, the https address X-Hub sends webhooks to (`${PUBLIC_URL}/webhook`; required); `XHUB_API_BASE`, comma separated API hosts without the `/api/v1` suffix (optional, default `api`, `api2`, `api3` of `x-hub.online`); `PORT` (default 8787); `DATA_FILE` (default `./data.json`).

  The example is a sketch to copy from, not a product: no rate limits, no real accounts. Prices live only in its catalog. It keeps reading an expired order for 24 hours, because a bank can confirm late but not forever. Then open http://localhost:8787. X-Hub sends webhooks only to a public `https` address, so `PUBLIC_URL` must reach this server (a tunnel or a host with TLS). Without webhooks the example still sees the payment: it reads it on every order check.
- [examples/web](examples/web/index.html): a page with three products on `mountXHubSheet`.
- [examples/unity](examples/unity/README.md): Unity WebGL over the bridge. An example, not supported.

## X-Hub docs

[Create a payment](https://docs.x-hub.online/en/payments/create/), [customer data](https://docs.x-hub.online/en/payments/client-data/), [statuses and edge cases](https://docs.x-hub.online/en/payments/edge-cases/), [webhook signature](https://docs.x-hub.online/en/webhooks/signature/), [webhook delivery and retries](https://docs.x-hub.online/en/webhooks/delivery/), [refunds](https://docs.x-hub.online/en/payments/refunds/), [error codes](https://docs.x-hub.online/en/reference/errors/).

## Development

```bash
npm ci
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
npm pack
```

`npm test` builds the package, then runs the unit tests and the build guards (bundle size, no merchant secret header in the browser bundle, no server imports in the web entry, docs examples compile). `npm run test:e2e` runs the payment sheet in a browser; screenshots land in `test/artifacts`. Node 20+ at runtime; development tools need Node 22+.

## License

MIT, see [LICENSE](LICENSE).
