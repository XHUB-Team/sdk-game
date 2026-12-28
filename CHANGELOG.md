# Changelog

All notable changes to `@x_hub/sdk-game`. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions: [SemVer](https://semver.org/).

Все заметные изменения пакета `@x_hub/sdk-game` на русском идут вторым разделом ниже.

## [0.5.0] - 2026-12-29

### Added

- the sheet sends its steps to your game server: `POST {baseUrl}/steps` with the player token, from the web sheet (`httpGameBackend`), Android and iOS. The queue is its own: a step never holds an order request and an error never reaches the player. A server without `/steps` keeps working
- **web, Android, iOS:** `attemptId` in every step: one tap on "Buy" is one attempt. The bridge message `open` takes `attemptId`, so an engine that brings a purchase back goes on with its attempt; Android keeps it by itself
- **web, Android, iOS:** the step `order_shown`: the player sees the price and the payment methods, once per sheet
- **server:** `sendSheetSteps(body, receivedAt)` passes the steps to X-Hub and corrects the clock of the device by `sentAt`
- **Unity:** `XHubPay.OnEvent` hears the steps in C# on the main thread
- **examples:** the node backend takes `/api/steps` and sends the steps to X-Hub in one batch a second

### Changed

- **web, Android:** a sheet brought back with its order no longer reports `sheet_opened` a second time
- **web, Android:** a sheet brought back with its order reports `returned` whatever became of the order: before, one paid or closed while the game was dead gave no `returned`. The step to X-Hub (`POST /p/<id>/step`) goes in these cases too

## [0.5.0] - 2026-12-29 (на русском)

### Added

- окно шлёт свои шаги вашему серверу игры: `POST {baseUrl}/steps` с пропуском игрока, из веб-окна (`httpGameBackend`), Android и iOS. Очередь у них своя: шаг не держит запрос заказа, а его ошибку игрок не видит. Сервер без `/steps` работает как раньше
- **веб, Android, iOS:** `attemptId` в каждом шаге: одно нажатие «Купить» это одна попытка. Сообщение моста `open` принимает `attemptId`, и движок, поднявший покупку снова, продолжает её попытку; Android хранит его сам
- **веб, Android, iOS:** шаг `order_shown`: игрок видит цену и способы оплаты, один раз на окно
- **сервер:** `sendSheetSteps(body, receivedAt)` передаёт шаги в X-Hub и правит часы устройства по `sentAt`
- **Unity:** `XHubPay.OnEvent` отдаёт шаги в C# в главном потоке
- **примеры:** бэкенд на node принимает `/api/steps` и отправляет шаги в X-Hub одной пачкой в секунду

### Changed

- **веб, Android:** окно, поднятое снова со своим заказом, больше не сообщает `sheet_opened` второй раз
- **веб, Android:** окно, поднятое снова со своим заказом, сообщает `returned`, чем бы заказ ни кончился: раньше у заказа, который оплатили или закрыли, пока игра была убита, этого шага не было. В X-Hub (`POST /p/<id>/step`) шаг теперь тоже уходит и в этих случаях

## [0.4.0] - 2026-12-28

### Added

- the native iOS library (`ios/`, a Swift package, iOS 16.4+): the same one call `XHubPay.buy`, the card page in Safari inside the game, SBP straight to the bank application when the order has `sbpLink`
- iPhone and iPad builds in the Unity package: `XHubPay.Buy` works as on Android; an editor script adds the `xhub-game` URL scheme to Info.plist and stops an iOS build below 16.4
- ready `xhub-sdk-ios-0.4.0.zip` on the release page

### Changed

- **examples:** the `/return` page of the node backend opens the game on iPhone and iPad too, by `xhub-game://return`

## [0.4.0] - 2026-12-28 (на русском)

### Added

- родная библиотека iOS (`ios/`, Swift-пакет, iOS 16.4+): та же одна команда `XHubPay.buy`, страница карты в Safari внутри игры, СБП сразу в приложение банка, когда у заказа есть `sbpLink`
- сборки для iPhone и iPad в пакете Unity: `XHubPay.Buy` работает как на Android; скрипт редактора добавляет схему `xhub-game` в Info.plist и останавливает сборку iOS ниже 16.4
- готовый `xhub-sdk-ios-0.4.0.zip` на странице выпуска

### Changed

- **примеры:** страница `/return` бэкенда на node открывает игру и на iPhone и iPad, ссылкой `xhub-game://return`

## [0.3.0] - 2026-12-28

### Changed

- **breaking, web:** `BuyResult.status` is `paid`, `pending`, `closed` or `failed`, the same as on Android and Unity: `cancelled` became `pending` or `closed`, `busy` became `failed` with `BUSY`, `late_possible` is gone, such an answer is `pending`
- **web:** a 404 on `GET` of an order means the order is closed; on `ORDER_CLOSED` from `pay` the sheet takes a new order once by itself; the bridge has new messages `back` and `open_failed`, and `open` takes `orderId`
- **examples:** the node backend answers `sbpLink`, reads X-Hub sparingly, takes payment methods from X-Hub, sends `ttl_minutes` so that `expires_at` is the time to pay, and serves a `/return` page that opens the Android game

### Added

- the native Android library (`android/`, `XHubPay.buy`, the payment page inside the same sheet) and the Unity package (`unity/`)
- ready `xhub-sdk-0.3.0.aar` and `online.xhub.sdk-0.3.0.tgz` on the release page
- the sheet works from Chrome and Android System WebView 87; an older WebView on Android gets `failed` with `WEBVIEW_OUTDATED`
- optional `methods` of an order: the sheet shows only them
- optional product image (`icon`); success shows it with no button and closes itself in 2 s
- `onEvent` with the steps of the sheet and the `event` message of the bridge; steps of SBP payments reach X-Hub analytics
- SBP on Android and Unity: the player picks a bank in the sheet and its application opens at once; the order needs `sbpLink`, without it SBP goes through the payment page
- `getSbpLink` of the server client: the bank link of a payment for `sbpLink`
- "Another bank or method" on the waiting screen: back to the choice while the payment is still watched

### Fixed

- a tap on "Pay" with an order that is already paid shows success, not "not paid"
- **server:** the client does not follow redirects, so the API keys never reach another host; `verifyWebhook` throws on an empty secret instead of accepting a signature made with it

## [0.3.0] - 2026-12-28 (на русском)

### Changed

- **ломающее, веб:** `BuyResult.status` это `paid`, `pending`, `closed` или `failed`, как на Android и Unity: `cancelled` стал `pending` или `closed`, `busy` стал `failed` с `BUSY`, `late_possible` убран, такой ответ это `pending`
- **веб:** 404 на `GET` заказа значит, что заказ закрыт; на `ORDER_CLOSED` из `pay` окно один раз само берёт новый заказ; в мосте новые сообщения `back` и `open_failed`, а `open` принимает `orderId`
- **примеры:** бэкенд на node отдаёт `sbpLink`, бережёт чтения X-Hub, берёт способы оплаты из X-Hub, передаёт `ttl_minutes`, чтобы `expires_at` был сроком оплаты, и отдаёт страницу `/return`, открывающую игру на Android

### Added

- родная библиотека Android (`android/`, `XHubPay.buy`, страница оплаты в той же панели) и пакет Unity (`unity/`)
- готовые `xhub-sdk-0.3.0.aar` и `online.xhub.sdk-0.3.0.tgz` на странице выпуска
- окно работает начиная с Chrome и Android System WebView 87; WebView старше на Android получает `failed` с `WEBVIEW_OUTDATED`
- необязательные `methods` у заказа: окно показывает только их
- необязательная картинка товара (`icon`): она видна и на экране успеха, который без кнопки и сам закрывается через 2 с
- `onEvent` с шагами окна и сообщение моста `event`; шаги платежей СБП попадают в аналитику X-Hub
- СБП на Android и Unity: банк выбирают в окне, и сразу открывается его приложение; заказу нужен `sbpLink`, без него СБП идёт страницей оплаты
- `getSbpLink` в клиенте сервера: ссылка СБП платежа для `sbpLink`
- «Другой банк или способ» на ожидании: обратно к выбору, за платежом окно следит дальше

### Fixed

- «Оплатить» на уже оплаченном заказе показывает успех, а не «не прошла»
- **server:** клиент не идёт по перенаправлениям, и ключи API не попадают на чужой хост; `verifyWebhook` с пустым секретом бросает ошибку, а не принимает подпись, сделанную им же

## [0.2.0] - 2026-12-14

### Changed

- the package is renamed to `@x_hub/sdk-game` and installs from npm: `npm i @x_hub/sdk-game`; imports change to `@x_hub/sdk-game/server` and `@x_hub/sdk-game/web`, the API stays the same
- releases are published to npm from GitHub Actions on a version tag, with provenance

## [0.2.0] - 2026-12-14 (на русском)

### Changed

- пакет переименован в `@x_hub/sdk-game` и ставится из npm: `npm i @x_hub/sdk-game`; импорты меняются на `@x_hub/sdk-game/server` и `@x_hub/sdk-game/web`, API прежний
- выпуски публикуются в npm из GitHub Actions по тегу версии, с provenance

## [0.1.0] - 2026-12-11

First release.

### Added

- **server** (`@xhub/game-sdk/server`, Node 20+): `createXHubClient` with payment calls (`createPayment`, `getPayment`, `listPayments`, `getPaymentSbpLink`, `listPaymentMethods`), refund calls (`createRefund`, `getRefund`, `listRefunds`, `cancelRefund`) and a sandbox call (`expireSandboxPayment`); the Idempotency-Key is derived from `orderId`, failover to the reserve addresses happens only when there was no answer, `XHubError` has the kinds `input`, `auth`, `rejected`, `unknown`
- **server:** `verifyWebhook` (HMAC-SHA256 signature over the raw body, a 5 minute window, `XHubWebhookError`) and the order verdict: `checkOrderPayment` and `orderVerdict` (`paid`, `pending`, `closed`, `refunded`, `foreign`)
- **web** (`@xhub/game-sdk/web`, under 30 KB gzip, no dependencies): the payment sheet `mountXHubSheet` over a game in a Shadow DOM, themes `light`, `dark`, `auto`, languages `ru` and `en`; the order at the game backend, payment in an X-Hub tab, waiting for the outcome until the link expires, and a late payment after the "not paid" screen
- **web:** `httpGameBackend` over HTTP and `bridgeGameBackend` for a game engine WebView: `open`, `resume`, `close`, `reply` to the sheet and `request`, `open_url`, `paid`, `closed` from it; 401 and 403 show "unavailable"; the payment URL opens only on allowed hosts (`isAllowedPaymentUrl`, `extraOrigins`)
- **web:** the lifetime of the link counts from the moment the order arrives, and the optional order field `serverTime` makes it independent of the device clock
- **examples:** a game backend on `node:http`, a page with three products and a Unity WebGL example over the bridge
- README in English and Russian with the purchase path, the `GameBackend` and bridge contract, errors and integration rules; the `xhub-game-sdk` skill for an AI agent; the examples and the skill ship in the package
- MIT license

## [0.1.0] - 2026-12-11 (на русском)

Первый выпуск.

### Added

- **server** (`@xhub/game-sdk/server`, Node 20+): клиент `createXHubClient` с ручками платежей (`createPayment`, `getPayment`, `listPayments`, `getPaymentSbpLink`, `listPaymentMethods`), возвратов (`createRefund`, `getRefund`, `listRefunds`, `cancelRefund`) и песочницы (`expireSandboxPayment`); ключ идемпотентности из `orderId`, переход на резервные адреса только когда ответа не было, ошибки `XHubError` с видами `input`, `auth`, `rejected`, `unknown`
- **server:** `verifyWebhook` (подпись HMAC-SHA256 по сырому телу, окно в 5 минут, `XHubWebhookError`) и вердикт заказа: `checkOrderPayment` и `orderVerdict` (`paid`, `pending`, `closed`, `refunded`, `foreign`)
- **web** (`@xhub/game-sdk/web`, до 30 КБ gzip, без зависимостей): окно оплаты `mountXHubSheet` поверх игры в Shadow DOM, темы `light`, `dark`, `auto`, языки `ru` и `en`; заказ у бэкенда игры, оплата во вкладке X-Hub, ожидание итога до конца срока ссылки и поздняя оплата после экрана «не оплачено»
- **web:** `httpGameBackend` по HTTP и `bridgeGameBackend` для WebView движка: сообщения `open`, `resume`, `close`, `reply` в движок и `request`, `open_url`, `paid`, `closed` из окна; 401 и 403 дают «недоступно»; адрес оплаты открывается только на разрешённых хостах (`isAllowedPaymentUrl`, `extraOrigins`)
- **web:** срок ссылки считается от получения заказа, необязательное поле заказа `serverTime` делает его независимым от часов устройства
- **examples:** бэкенд игры на `node:http`, страница с тремя товарами и пример Unity WebGL поверх моста
- README на английском и русском с путём покупки, контрактом `GameBackend` и моста, ошибками и правилами интеграции; скилл `xhub-game-sdk` для ИИ-агента; примеры и скилл входят в пакет
- лицензия MIT

[0.3.0]: https://github.com/XHUB-Team/sdk-game/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/XHUB-Team/sdk-game/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/XHUB-Team/sdk-game/releases/tag/v0.1.0
