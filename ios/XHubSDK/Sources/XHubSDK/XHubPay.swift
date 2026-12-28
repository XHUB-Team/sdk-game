import UIKit

/// Вход в SDK: один раз настроить, дальше покупать одной командой.
@MainActor
public enum XHubPay {
    /// Схема ссылки возврата в игру. Приложение объявляет её в CFBundleURLTypes и отдаёт такие ссылки в handle.
    public static let returnScheme = "xhub-game"

    static var server: GameServer?
    static var events: ((SheetEvent) -> Void)?
    /// Покупка, панель которой сейчас открыта. Вторая рядом не начинается.
    static var current: SheetViewController?

    /// serverURL: адрес сервера игры, у которого есть /orders. X-Hub и его ключи игре не нужны.
    public static func configure(serverURL: URL, token: @escaping PlayerToken) {
        precondition(serverURL.scheme == "https", "serverURL must be https: \(serverURL)")
        server = GameServer(baseURL: serverURL, token: token)
    }

    /// Шаги окна для аналитики игры. nil снимает.
    public static func onEvent(_ listener: ((SheetEvent) -> Void)?) {
        events = listener
    }

    public static func buy(from presenter: UIViewController, productId: String, display: Display, completion: @escaping (BuyResult) -> Void) {
        guard let server else {
            completion(BuyResult(status: .failed, orderId: nil, reason: "NOT_CONFIGURED"))
            return
        }
        if let previous = current {
            if previous.presentingViewController != nil {
                completion(BuyResult(status: .failed, orderId: nil, reason: "BUSY"))
                return
            }
            // Панель убрали вместе с экраном игры: прежняя покупка получает свой ответ.
            previous.finish(nil)
        }
        let sheet = SheetViewController(purchase: Purchase(server: server, productId: productId, display: display, completion: completion))
        current = sheet
        var top = presenter
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        top.present(sheet, animated: false)
    }

    /// Ссылка со схемой возврата: true, если она наша. Из ссылки ничего не читается: исход скажет сервер игры.
    @discardableResult
    public static func handle(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == returnScheme else { return false }
        current?.returned()
        return true
    }
}

/// Пропуск игрока для сервера игры. Зовётся перед каждым запросом и может ходить в сеть; nil: игрок не вошёл.
public typealias PlayerToken = () async throws -> String?

/// Что показать игроку в панели. Цены здесь нет: её называет сервер игры в заказе.
public struct Display {
    public let title: String
    public let description: String
    /// Картинка товара: https или data:image/png|jpeg|webp;base64 до 1 МБ. SDK её не перерисовывает.
    public let icon: String?

    public init(title: String, description: String, icon: String? = nil) {
        self.title = title
        self.description = description
        self.icon = icon
    }
}

/// Итог покупки. Товар выдаёт сервер игры по своему заказу, а не игра по этому ответу.
public struct BuyResult: Equatable {
    public enum Status: String {
        /// Сервер игры видит заказ оплаченным.
        case paid = "PAID"
        /// Денег не будет: игрок передумал до оплаты или заказ закрыт.
        case closed = "CLOSED"
        /// Платёж создан и ещё может пройти: спросите сервер позже. Повторная покупка создаёт новый заказ.
        case pending = "PENDING"
        /// Покупка не состоялась по причине из reason.
        case failed = "FAILED"
    }

    public let status: Status
    /// Заказ сервера игры или nil, если до заказа не дошло.
    public let orderId: String?
    /// Код причины для failed, иначе nil.
    public let reason: String?
}

/// Шаг окна: что сделал игрок. Исхода здесь нет, исход это ответ buy и сервер игры.
public struct SheetEvent: Equatable {
    /// sheet_opened, order_shown, method_chosen, pay_started, link_opened, returned, paid, closed.
    public let type: String
    public let productId: String
    public let attemptId: String
    /// nil, пока заказа нет.
    public let orderId: String?
    /// Часы телефона, мс.
    public let at: Int64
    /// sbp, card или nil.
    public let method: String?
    /// Только у closed: экран, на котором закрыли.
    public let screen: String?

    init(_ event: [String: Any]) {
        type = event["type"] as? String ?? ""
        productId = event["productId"] as? String ?? ""
        attemptId = event["attemptId"] as? String ?? ""
        orderId = event["orderId"] as? String
        at = (event["at"] as? NSNumber)?.int64Value ?? 0
        method = event["method"] as? String
        screen = event["screen"] as? String
    }

    var fields: [String: Any] {
        var fields: [String: Any] = ["type": type, "productId": productId, "attemptId": attemptId, "at": at]
        fields["orderId"] = orderId
        fields["method"] = method
        fields["screen"] = screen
        return fields
    }
}

/// Только для ios/demo: у поддельного сервера нет TLS и нет страницы на адресе X-Hub. Игре это не видно.
@_spi(Demo)
@MainActor
public enum DemoBench {
    public static func configure(serverURL: URL, token: @escaping PlayerToken) {
        XHubPay.server = GameServer(baseURL: serverURL, token: token)
    }

    public static func openPages(at prefix: String?) {
        PaymentPage.demoPages = prefix
    }
}
