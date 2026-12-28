# X-Hub Pay for Unity

A thin wrapper over the [Android library](../android/README.md): one call opens the payment sheet over the game, the answer comes once. Built into a game with Unity 6 (6000.4) and run on a phone.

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
| `Failed` | see `result.Reason`, the codes are those of the [Android library](../android/README.md) |

Goods are delivered by your server, never by this answer: read the inventory from it at every start. Step events are not in the Unity wrapper yet.

A product image is the optional third argument, `new ProductDisplay("100 gems", "A small pouch", icon)`: an `https` address or `data:image/png|jpeg|webp;base64` up to 1 MB. From a readable texture: `"data:image/png;base64," + Convert.ToBase64String(texture.EncodeToPNG())`.

Requirements: an Android build with Minimum API Level 26 or higher (Player Settings, Android; the library declares it, a lower one does not build) and Android System WebView 87+ on the device.

Call both from the Unity main thread; the answer comes there too. Unity is paused while the sheet is open, so the token is taken once, at `Buy`: give one that lives longer than a payment. In the editor and on other platforms `Buy` answers `Failed` with `UNSUPPORTED_PLATFORM`. If the system killed the game during a payment, there is no answer: your server knows the outcome, and the next `Buy` is a new order.

Your server: the same three endpoints, `sbpLink` for the banks in the sheet and the return page as for [Android](../android/README.md#your-server).

## Install

Take `online.xhub.sdk-<version>.tgz` from the [release page](https://github.com/XHUB-Team/sdk-game/releases/latest) and install it with Package Manager, "Install package from tarball". To pack it yourself:

```bash
npm ci
cd android && ./gradlew :xhub-sdk:assembleRelease && cd ..
cp android/xhub-sdk/build/outputs/aar/xhub-sdk-release.aar unity/Runtime/Plugins/Android/xhub-sdk.aar
npm pack ./unity
```
