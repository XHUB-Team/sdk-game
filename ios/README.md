# X-Hub Pay for iOS

One call opens the payment sheet over the game and answers once. For SBP the player picks a bank in the sheet and its application opens at once. The card page opens in Safari inside the game (`SFSafariViewController`). Swift, no dependencies, iOS 16.4 and later.

A Unity game does not need this package: the [Unity package](../unity/README.md) carries it.

## Install

Take `xhub-sdk-ios-<version>.zip` from the [release page](https://github.com/XHUB-Team/sdk-game/releases/latest) and unpack it next to your Xcode project. In Xcode choose File, Add Package Dependencies, Add Local, pick the unpacked folder and add its library to your app target.

The package cannot be added by the repository URL: it lives in a subfolder, and the sheet page in it is built from `src/web`.

## Use

```swift
import XHubSDK

XHubPay.configure(serverURL: URL(string: "https://game.example.com/api")!) { session.token }

XHubPay.buy(from: self, productId: "gems_100", display: Display(title: "100 gems", description: "A small pouch")) { result in
    refreshInventory()
}
```

The payment page returns to the game by a link with the scheme `xhub-game`. Pass it to the SDK, in a scene delegate:

```swift
func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    for context in contexts { XHubPay.handle(context.url) }
}
```

In SwiftUI it is `.onOpenURL { XHubPay.handle($0) }`, without scenes `application(_:open:options:)` of the app delegate. `handle` answers `false` for a link that is not ours.

`from:` is the view controller the sheet is shown over. `configure` takes the `https` address of your game server and stops the app on any other. `Display(title:description:icon:)` adds a product image (`https` or `data:image/png|jpeg|webp;base64`, up to 1 MB). `XHubPay.onEvent { event in ... }` hears the steps of the sheet (`event.type`, `event.attemptId`, `event.orderId`, `event.screen`).

| `result.status` | Meaning |
|---|---|
| `.paid` | your server saw the order paid |
| `.pending` | a payment exists and may still arrive: ask your server later |
| `.closed` | no money will come |
| `.failed` | see `result.reason`: `BUSY`, `NOT_CONFIGURED`, `NO_PAYMENT_METHODS`, `BAD_PAYMENT_URL`, `WEBVIEW_GONE`, `SHEET_NOT_LOADED`, or an error code of your server |

Goods are delivered by your server, never by this answer. Read the inventory from your server at every start and when the game comes back to the front.

- Call the SDK from the main thread, the answer comes there. The token closure is `async`, it is asked before every request.
- The sheet takes the language of the phone (Russian or English) and the light theme.
- SBP goes straight to the bank application only when your server answers `sbpLink` in the order ([how](../README.md#your-backend-for-the-sheet)). Without it, SBP opens the X-Hub payment page the same way as a card. No application of that bank on the phone: the sheet shows the banks again, the payment stays the same.
- The player closes the card page with "Done" and is back on the waiting sheet. When your server sees the order paid or closed, the page closes by itself.
- Closing the sheet ends the purchase: the next `buy` is a new order with the usual choice.
- If iOS stopped the game while the player was in the bank, there is no answer and the sheet does not come back: your server knows the outcome.

## Info.plist

Add the URL scheme `xhub-game` (Xcode: target, Info, URL Types):

```xml
<key>CFBundleURLTypes</key>
<array>
    <dict>
        <key>CFBundleURLSchemes</key>
        <array>
            <string>xhub-game</string>
        </array>
    </dict>
</array>
```

`LSApplicationQueriesSchemes` is not needed: the sheet opens a bank application without asking whether it is there. The scheme is the same for every game with the SDK: with two of them on one phone iOS decides which one opens.

## Your server

The three order endpoints from the [package README](../README.md#your-backend-for-the-sheet), and:

- `sbpLink` in the order of an SBP payment, so that the bank opens at once;
- answer 404 to an order of another player;
- optional `POST /steps`: the library sends the steps of the sheet there by itself ([how](../README.md#steps-of-the-sheet)). Without it the purchase works the same;
- pass an address that ends with `/return` as `successUrl`. The page there opens the game by `xhub-game://return`, iOS asks the player before it does: copy [examples/node/return.html](../examples/node/return.html).

## Build it yourself

The sheet page is built from `src/web` (Node 22.18 or newer), then `ios/XHubSDK` is a Swift package as it is. In the repository root:

```bash
npm ci
node android/xhub-sdk/sheet/build.mjs ios/XHubSDK/Sources/XHubSDK/Resources/sheet.html
```
