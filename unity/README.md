# X-Hub Pay for Unity

A thin wrapper over the [Android library](../android/README.md) and the [iOS library](../ios/README.md): one call opens the payment sheet over the game, the answer comes once. Made with Unity 6 (6000.4). Both builds have been run on a phone with a live payment; on the iPhone it was a card payment, and SBP was checked up to opening a bank application, not with a real bank.

```csharp
XHubPay.Configure("https://game.example.com/api", () => session.Token);

XHubPay.Buy("gems_100", new ProductDisplay("100 gems", "A small pouch"), result => RefreshInventory());
```

The classes are in the namespace `XHub`. `Configure` takes the `https` address of your game server. The "Shop" sample of the package buys one product: point your button at its `Buy`.

| `result.Status` | Meaning |
|---|---|
| `Paid` | your server saw the order paid |
| `Pending` | a payment exists and may still arrive: ask your server later |
| `Closed` | no money will come |
| `Failed` | see `result.Reason`, the codes are those of the [Android](../android/README.md) and [iOS](../ios/README.md) libraries |

Goods are delivered by your server, never by this answer: read the inventory from it at every start.

A product image is the optional third argument, `new ProductDisplay("100 gems", "A small pouch", icon)`: an `https` address or `data:image/png|jpeg|webp;base64` up to 1 MB. From a readable texture: `"data:image/png;base64," + Convert.ToBase64String(texture.EncodeToPNG())`.

## Steps of the sheet

```csharp
XHubPay.OnEvent(step => analytics.Log(step.Type, step.ProductId, step.Method, step.Screen));
```

Call it once at start, before `Buy`. The steps come in order: `sheet_opened`, `order_shown` (the player sees the price), `method_chosen`, `pay_started`, `link_opened`, `returned`, `paid`, `closed`. A step has `Type`, `ProductId`, `AttemptId` (one tap on "Buy"), `OrderId`, `Method` (`sbp` or `card`), `Screen` (only at `closed`) and `At`, the clock of the phone in ms; what a step does not have is `null`. There is one listener, the last one; `OnEvent(null)` takes it off. An exception in it goes to the Unity log and nothing is lost. Never deliver goods by a step.

On Android Unity is paused while the sheet is open, so the steps come together when the game is back on the screen; `At` keeps the real moment. If the system killed the game during a payment, the steps after that come only when the game has called `OnEvent` again. The library sends all of them to `POST /steps` of your server anyway ([how](../README.md#steps-of-the-sheet)), and with it X-Hub counts the way from "Buy" to paid.

Requirements: an Android build with Minimum API Level 26 or higher (Player Settings, Android; the library declares it, a lower one does not build) and Android System WebView 87+ on the device; an iOS build with Target minimum iOS Version 16.4 or higher.

Call all of them from the Unity main thread; the answer comes there too. The token is taken once, at `Buy` (on Android Unity is paused while the sheet is open): give one that lives longer than a payment. In the editor and on other platforms `Buy` answers `Failed` with `UNSUPPORTED_PLATFORM`. If the system killed the game during a payment, there is no answer: your server knows the outcome, and the next `Buy` is a new order.

## iOS

The package brings the Swift sources and the sheet into the Xcode project, and its editor script adds the URL scheme `xhub-game` to Info.plist: the payment page returns to the game by `xhub-game://return`, the package takes the link itself. There is nothing to add in Xcode by hand, signing and building are as for any Unity game.

One setting is yours: Player Settings, iOS, Target minimum iOS Version 16.4 or higher. An iOS build with a lower one stops with a message.

`LSApplicationQueriesSchemes` is not needed: the sheet opens a bank application without asking whether it is there. The sheet takes the language of the phone, the card page opens in Safari inside the game. The scheme is the same for every game with the SDK: with two of them on one phone iOS decides which one opens. An `https` address is required by `Configure`; with another one `Buy` answers `NOT_CONFIGURED`. `Buy` answers `NO_WINDOW` when the game has no window to show the sheet over.

Your server: the same three endpoints, `sbpLink` for the banks in the sheet and the return page, as for [iOS](../ios/README.md#your-server).

## Install

Take `online.xhub.sdk-<version>.tgz` from the [release page](https://github.com/XHUB-Team/sdk-game/releases/latest) and install it with Package Manager, "Install package from tarball". To pack it yourself:

```bash
npm ci
cd android && ./gradlew :xhub-sdk:assembleRelease && cd ..
cp android/xhub-sdk/build/outputs/aar/xhub-sdk-release.aar unity/Runtime/Plugins/Android/xhub-sdk.aar
node android/xhub-sdk/sheet/build.mjs unity/Runtime/Plugins/iOS/XHubSDK.bundle/sheet.html
cat ios/XHubSDK/Sources/XHubSDK/*.swift > unity/Runtime/Plugins/iOS/XHubCore.swift
npm pack ./unity
```
