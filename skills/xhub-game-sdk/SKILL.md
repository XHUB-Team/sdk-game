---
name: xhub-game-sdk
description: Use when adding X-Hub in-game purchases to a game with the @x_hub/sdk-game TypeScript package - the payment sheet over a web or WebGL game (mountXHubSheet, httpGameBackend, bridgeGameBackend, the WebView bridge for Unity and other engines), the merchant game backend (createXHubClient, createPayment, verifyWebhook, checkOrderPayment), order verdicts, delivering goods once, the native Android and iOS libraries and Unity package (XHubPay.buy), late payments, sandbox testing.
---

# X-Hub game SDK

`@x_hub/sdk-game` is one TypeScript package with two entries. The game never talks to X-Hub and never holds keys: it talks to the merchant backend, and only the backend talks to X-Hub.

- `@x_hub/sdk-game/server` (Node 20+): `createXHubClient` (payments, refunds, sandbox), `DEFAULT_BASE_URLS`, `verifyWebhook`, `checkOrderPayment`, `orderVerdict`, `PAYMENT_STATUSES`, `XHubError`, `XHubWebhookError`, and the types of inputs and answers (`CreatePaymentInput`, `Payment`, `Refund`, `Page`, `OrderVerdict`, ...).
- `@x_hub/sdk-game/web` (browser, WebView): `mountXHubSheet` (returns `buy`, `close`, `destroy`), `httpGameBackend`, `bridgeGameBackend`, `isAllowedPaymentUrl`, `BackendError`, and the types `GameBackend`, `OrderView`, `BuyResult`, `BridgeIn`, `BridgeOut`, `MountOptions`, `SheetEvent`, ...

The package does not deliver goods, keep purchase history or know products and players. The integrator writes the backend: catalog, orders, delivery.

## Where to read

Paths are relative to the root of the package repository; X-Hub docs are at https://docs.x-hub.online/en/.

| Task | Read |
|---|---|
| Install, the whole purchase path with code | `README.md`, "Install" and "The path of one purchase" |
| Backend endpoints the sheet calls, order shape, error codes | `README.md`, "Your backend for the sheet" |
| A working backend to copy from | `examples/node/server.ts` |
| A page with the sheet | `examples/web/index.html` |
| A native Android, iOS or Unity game: one call `XHubPay.buy` | `android/README.md`, `ios/README.md`, `unity/README.md` (GitHub, not in npm) |
| Unity WebGL or another engine WebView | `README.md`, "Game engines: the WebView bridge"; `examples/unity/README.md` |
| Steps of the sheet from "Buy" to paid, `POST /steps` | `README.md`, "Steps of the sheet"; Unity: `unity/README.md` |
| `XHubError` kinds and what to do | `README.md`, "Errors of the server entry" |
| Rules with reasons | `README.md`, "Best practices" |
| Payment fields, customer data | X-Hub `payments/create/`, `payments/client-data/` |
| Webhook signature and redelivery | X-Hub `webhooks/signature/`, `webhooks/delivery/` |
| Statuses, late payment, amount mismatch | X-Hub `payments/edge-cases/` |
| Sandbox | X-Hub `start/sandbox/` |
| Error codes of the API | X-Hub `reference/errors/` |

## Steps

1. Backend: a server-side catalog with prices as strings (`"170.00"`); orders bound to the player; `POST /orders`, `POST /orders/:id/pay`, `GET /orders/:id` answering the order shape from the README (with `serverTime`), refusals as `{ error, message }`.
2. `pay` calls `createPayment` with `orderId`, the amount from the order, `method` (`sbp`, `card`, or `sberpay`; the sheet offers `sbp` and `card`), `description`, the player as `customer: { id, registeredAt, phone, email }`, `successUrl` (for Android and iOS an address on your game server that ends with `/return`, see `android/README.md`), `webhookUrl` (all required, a missing one throws `kind: 'input'`), and `extra: { ttl_minutes: 15 }` (without it an SBP link may be deferred: `expires_at` is 24 hours ahead and changes when the player opens it); stores `payment.id`, `payment_url`, `expires_at`; for `sbp` also `sbpLink` from `getSbpLink(payment.id)` (not read: retry on the next `pay`). With `sbpLink` the Android or iOS sheet opens the bank app at once, without it the page. A repeated `pay` answers the stored payment.
3. Webhook endpoint: `verifyWebhook({ rawBody, headers, secret })` on the raw body, find the order by `paymentId`, `checkOrderPayment(client, { paymentId, orderId, amountRub })`, deliver on `paid`.
4. `GET /orders/:id` and a game-start endpoint re-read the payment of waiting and expired orders the same way: the sheet sees only your order, so `GET /orders/:id` must call `checkOrderPayment` itself and move `state` (the table is in the README), it cannot wait for the webhook. `POST /orders` always makes a new order, with the optional `methods`.
5. Web game: `mountXHubSheet({ backend: httpGameBackend({ baseUrl, getToken }), container })`, `sheet.buy(productId, { title, description })`. Android: `XHubPay.configure(serverUrl, token)`, `XHubPay.buy(activity, productId, display, callback)`; iOS: `XHubPay.configure(serverURL:token:)`, `XHubPay.buy(from:productId:display:completion:)`, URL scheme `xhub-game` in Info.plist and its links to `XHubPay.handle`; Unity: `XHubPay.Configure(serverUrl, token)`, `XHubPay.Buy(productId, display, done)`; no sheet of your own. The answer is `paid`, `pending`, `closed` or `failed`; then refresh the inventory from the backend whatever it is. `display.icon` shows the product image; `onEvent` (web), `XHubPay.onEvent` (Android, iOS) or `XHubPay.OnEvent` (Unity) hears the steps of the sheet: `sheet_opened`, `order_shown`, `method_chosen`, `pay_started`, `link_opened`, `returned`, `paid`, `closed`, each with the `attemptId` of the tap on "Buy".
6. Steps in X-Hub (optional): `POST /steps` on the backend takes `{ sentAt, steps }` from the sheet with the player token (404 when an `orderId` is not of this player, 400 on a bad form, then 204 at once) and passes them with `sendSheetSteps(body, receivedAt)`, one batch a second for all players; copy `stepsOf` and `stepBatches` from `examples/node/server.ts`. The sheet sends them by itself, a server without `/steps` keeps selling.
7. Test in the sandbox (`xh_test_` keys): paid, failed, expired, two webhooks, X-Hub unreachable during the webhook.

## Rules

- The price comes only from the backend catalog. Never accept an amount from the game; the sheet never sends one.
- `apiSecret` and the webhook secret only in the backend environment. Never in the game, a WebView page, a build or git.
- Deliver only on the verdict `paid` from `checkOrderPayment`, once per `orderId`: mark the order delivered in the same write as the goods. Not on the webhook body, `successUrl` or the sheet's `BuyResult`.
- Webhook: 401 on `XHubWebhookError`; 200 after the order and delivery are saved; 503 when the payment cannot be read (X-Hub redelivers on 5xx, gives up on 4xx for most events).
- `createPayment` throws `kind: 'unknown'` (timeout, network, 429, 5xx except `502 PROVIDER_ERROR`, which is `rejected`): keep the order and repeat `createPayment` with the same `orderId` and the same body, including `method`. Same `orderId` means same Idempotency-Key and the same payment, never a second one. Answer the sheet `PAYMENT_STATUS_UNKNOWN`.
- `kind: 'rejected'` or `'auth'`: do not repeat unchanged. A new attempt for a payment needs a new order.
- Verdict `foreign`: the payment does not match the order (other `external_id` or amount); deliver nothing.
- Late payments are real: an expired link can still be paid. The sheet answers `pending` when a payment may still arrive; the game asks the backend about open orders at every start and shop visit.
- Send the player's real phone and email when you have them, the same `customer.id` for one player and the account registration date, not the payment time.
- Client methods: `createPayment`, `getPayment`, `listPayments` (no filter by `external_id`), `getSbpLink`, `listPaymentMethods`, `createRefund`, `getRefund`, `listRefunds`, `cancelRefund`, `sendSheetSteps`, `expireSandboxPayment`. Both `getSbpLink` (`null`) and `listPaymentMethods` (403) need the feature on for the account.
- `verifyWebhook` returns `webhookId` (the same on every redelivery: drop repeats by it), `event`, `paymentId` (`null` without a payment).
- Do not change the client's addresses: it already moves to reserve X-Hub addresses on network failures with the same key.
- In an engine WebView: set `window.XHubHost` before `mountXHubSheet`, pass `bridgeGameBackend()`, send nothing to `window.XHubSheet` before the sheet is mounted, answer every `request` within 20 s with a `reply` of the same `id` and the HTTP `status`, open `open_url` in the system browser (the sheet has already checked the host).
- Never call X-Hub sandbox-only endpoints (`/api/v1/sandbox/*`, `expireSandboxPayment`) from production code.

## По-русски

Краткий пересказ для русскоязычного интегратора; полные правила выше и в `README.ru.md`.

- Игра не говорит с X-Hub и не хранит ключи: с X-Hub говорит только бэкенд мерчанта (`createXHubClient`), игра говорит с бэкендом через окно оплаты (`mountXHubSheet`).
- Цена только из каталога на бэкенде. Товар выдаётся только по вердикту `paid` от `checkOrderPayment`, один раз на `orderId`.
- Вебхук: `verifyWebhook` по сырому телу; 401 на `XHubWebhookError`, 200 после записи, 503 если платёж не прочитать.
- В WebView движка задайте `window.XHubHost` до `mountXHubSheet` и передайте `bridgeGameBackend()`.
