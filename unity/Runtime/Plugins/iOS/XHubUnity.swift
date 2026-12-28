import UIKit

// Мост обёртки Unity (XHubPay.cs). Xcode игры собирает его одним модулем с ядром SDK из XHubCore.swift.

/// status: PAID, CLOSED, PENDING или FAILED. Строки живут только во время вызова.
public typealias XHubAnswer = @convention(c) (UnsafePointer<CChar>?, UnsafePointer<CChar>?, UnsafePointer<CChar>?) -> Void

@MainActor
private enum UnityBridge {
    /// Пропуск игрока Unity отдаёт вместе с покупкой, как на Android.
    static var pass: String?

    /// Ссылку xhub-game Unity сам рассылает уведомлением, поэтому игре не нужно писать для возврата ничего,
    /// а пакету не нужен свой Objective-C для подписки на события делегата приложения.
    static let returns = NotificationCenter.default.addObserver(
        forName: Notification.Name("kUnityOnOpenURL"), object: nil, queue: .main
    ) { note in
        guard let url = note.userInfo?["url"] as? URL else { return }
        MainActor.assumeIsolated { _ = XHubPay.handle(url) }
    }

    static var presenter: UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
        return window?.rootViewController
    }
}

@_cdecl("xhub_configure")
public func xhubConfigure(_ serverUrl: UnsafePointer<CChar>) {
    let address = String(cString: serverUrl)
    MainActor.assumeIsolated {
        _ = UnityBridge.returns
        // Ронять игру из-за адреса нельзя: без настройки покупка ответит NOT_CONFIGURED.
        guard let url = URL(string: address), url.scheme == "https" else {
            NSLog("XHubPay: serverUrl must be https: %@", address)
            return
        }
        XHubPay.configure(serverURL: url) { await UnityBridge.pass }
    }
}

@_cdecl("xhub_buy")
public func xhubBuy(_ productId: UnsafePointer<CChar>, _ title: UnsafePointer<CChar>, _ description: UnsafePointer<CChar>,
                    _ iconOrEmpty: UnsafePointer<CChar>, _ playerToken: UnsafePointer<CChar>?, _ callback: XHubAnswer) {
    // Строки C# живут только до возврата из вызова, поэтому копируются сразу.
    let product = String(cString: productId)
    let icon = String(cString: iconOrEmpty)
    let display = Display(title: String(cString: title), description: String(cString: description), icon: icon.isEmpty ? nil : icon)
    let pass = playerToken.map { String(cString: $0) }
    MainActor.assumeIsolated {
        guard let presenter = UnityBridge.presenter else {
            answer(callback, BuyResult(status: .failed, orderId: nil, reason: "NO_WINDOW"))
            return
        }
        UnityBridge.pass = pass
        XHubPay.buy(from: presenter, productId: product, display: display) { answer(callback, $0) }
    }
}

private func answer(_ callback: XHubAnswer, _ result: BuyResult) {
    let orderId = result.orderId.flatMap { strdup($0) }
    let reason = result.reason.flatMap { strdup($0) }
    result.status.rawValue.withCString { callback($0, orderId, reason) }
    free(orderId)
    free(reason)
}
