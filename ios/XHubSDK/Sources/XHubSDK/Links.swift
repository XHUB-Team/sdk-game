import Foundation

/// Какие ссылки оплаты SDK открывает. Список тот же, что в src/web/urls.ts, их сверяет ios/links.test.ts.
enum Links {
    private static let bankHost = "qr.nspk.ru"
    static let hosts = [
        "pay.x-hub.online",
        "api.x-hub.online",
        "api2.x-hub.online",
        "api3.x-hub.online",
        "app.x-hub.online",
        bankHost,
        "web.qr.nspk.ru",
    ]

    static func isPayment(_ url: String) -> Bool {
        hosts.contains(host(url))
    }

    /// Ссылка СБП: её открывает приложение банка, если оно есть.
    static func isBank(_ url: String) -> Bool {
        host(url) == bankHost
    }

    /// Ссылка СБП со схемой одного банка: её открывает только его приложение.
    static func isBankApp(_ url: String) -> Bool {
        // Совпасть обязана вся строка: $ в этих выражениях пропускает перевод строки в конце.
        url.range(of: "^bank[0-9]{12}://qr[.]nspk[.]ru/[A-Za-z0-9]{1,64}([?][A-Za-z0-9=&._-]*)?", options: .regularExpression)
            == url.startIndex..<url.endIndex
    }

    /// Строгий разбор: обратная черта и пробел, которые браузеры понимают по-разному, дают отказ.
    private static func host(_ url: String) -> String {
        guard !url.contains(where: { $0 == "\\" || $0.isWhitespace }),
              let parts = URLComponents(string: url),
              parts.scheme == "https", parts.user == nil, parts.password == nil,
              parts.port == nil || parts.port == 443 else { return "" }
        return parts.percentEncodedHost ?? ""
    }
}

/// Адрес, который открывается игроку.
@MainActor
enum PaymentPage {
    /// Только для ios/demo: где лежат его страницы вместо проверенной ссылки X-Hub. Игре поле не видно.
    static var demoPages: String?

    static func address(_ url: String) -> URL? {
        guard let checked = URL(string: url) else { return nil }
        guard let demoPages else { return checked }
        return URL(string: demoPages + checked.lastPathComponent)
    }
}
