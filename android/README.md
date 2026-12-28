# X-Hub Pay for Android

One call opens the payment sheet over the game and answers once. For SBP the player picks a bank in the sheet and its application opens at once. The card page opens inside the same sheet, which grows over the game; the player's browser is never opened. Java, no dependencies, Android 8 (API 26) and later with Android System WebView 87 or newer.

## Install

Take `xhub-sdk-<version>.aar` from the [release page](https://github.com/XHUB-Team/sdk-game/releases/latest), put it into `app/libs` and add it to `app/build.gradle`:

```groovy
dependencies {
    implementation files('libs/xhub-sdk-<version>.aar')
}
```

## Use

```java
import online.xhub.sdk.Display;
import online.xhub.sdk.XHubPay;

XHubPay.configure("https://game.example.com/api", () -> session.token());

XHubPay.buy(activity, "gems_100", new Display("100 gems", "A small pouch"), result -> refreshInventory());
```

`configure` takes the `https` address of your game server. `new Display("100 gems", "A small pouch", icon)` adds a product image (`https` or `data:image/png|jpeg|webp;base64`, up to 1 MB). `XHubPay.onEvent(e -> ...)` hears the steps of the sheet (`e.type`, `e.attemptId`, `e.orderId`, `e.screen`) on the main thread.

| `result.status` | Meaning |
|---|---|
| `PAID` | your server saw the order paid |
| `PENDING` | a payment exists and may still arrive: ask your server later |
| `CLOSED` | no money will come |
| `FAILED` | see `reason`: `BUSY`, `NOT_CONFIGURED`, `NO_PAYMENT_METHODS`, `BAD_PAYMENT_URL`, `WEBVIEW_MISSING`, `WEBVIEW_OUTDATED`, `WEBVIEW_GONE`, `SHEET_NOT_LOADED`, or an error code of your server |

Goods are delivered by your server, never by this answer. Read the inventory from your server at every start and when the game comes back to the front.

- Both calls work from any thread. The token supplier runs on a background thread before every request, the answer comes on the main thread.
- The sheet takes the language of the phone (Russian or English) and the light theme.
- SBP goes straight to the bank application only when your server answers `sbpLink` in the order ([how](../README.md#your-backend-for-the-sheet)). Without it, SBP opens the X-Hub payment page the same way as a card. No application of that bank on the phone: the sheet shows the banks again, the payment stays the same.
- The system Back goes one step back on the bank screens and closes the sheet everywhere else.
- Closing the sheet ends the purchase: the next `buy` is a new order with the usual choice.
- If the player leaves for the bank app and returns through the launcher icon, Android closes the sheet over a `singleTask` game. The sheet comes back by itself with the same order and the same bank page, so a 3-D Secure step in progress goes on.
- If the system killed the game while the player was in the bank and brings the same sheet back, the sheet goes on waiting for the same order. There is no callback for the killed purchase: your server knows the outcome.

## Your server

The three order endpoints from the [package README](../README.md#your-backend-for-the-sheet), and:

- `sbpLink` in the order of an SBP payment, so that the bank opens at once;
- answer 404 to an order of another player;
- optional `POST /steps`: the library sends the steps of the sheet there by itself ([how](../README.md#steps-of-the-sheet)). Without it the purchase works the same;
- pass an address on the same host that ends with `/return` as `successUrl`. The sheet catches the address itself. A bank that returns the player through a browser opens the page at that address, so it must open the game: copy [examples/node/return.html](../examples/node/return.html) and put your application id into it. The same page opens an [iOS](../ios/README.md) game by `xhub-game://return`.

## Build it yourself and try

You need Node 22.18 or newer, JDK 21 and the Android SDK (`ANDROID_HOME`). In the repository root, start the example game server and keep it running:

```bash
npm ci                                   # the sheet page is built from src/web
PORT=8788 PUBLIC_URL=https://your-tunnel XHUB_API_KEY=xh_test_... XHUB_API_SECRET=... XHUB_WEBHOOK_SECRET=... node examples/node/server.ts
```

In a second terminal, again from the repository root:

```bash
cd android
./gradlew :xhub-sdk:testDebugUnitTest
./gradlew :xhub-sdk:assembleRelease      # xhub-sdk/build/outputs/aar/xhub-sdk-release.aar
./gradlew :demo:assembleDebug            # the demo game
```

X-Hub sends webhooks only to a public `https` address, so `PUBLIC_URL` is your tunnel to port 8788. The demo game is set up for the emulator and reaches the example at `http://10.0.2.2:8788`; for a phone change the address in `DemoApplication.java` and `res/xml/network.xml`.
