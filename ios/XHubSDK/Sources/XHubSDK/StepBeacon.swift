import Foundation

/// Шаг окна в воронку X-Hub: странице панели сеть закрыта, поэтому POST делает библиотека. Ошибка сети покупку не трогает.
enum StepBeacon {
    static func allowed(_ url: String) -> Bool {
        guard Links.isPayment(url), let path = URLComponents(string: url)?.path else { return false }
        return path.range(of: "^/p/[0-9a-fA-F-]{36}/step$", options: .regularExpression) != nil
    }

    static func send(_ url: String) {
        guard let address = URL(string: url) else { return }
        var request = URLRequest(url: address, timeoutInterval: 5)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        URLSession.shared.dataTask(with: request).resume()
    }
}
