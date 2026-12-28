import Foundation

/// Сервер игры: три ручки заказа и шаги панели, те же, что у веб-панели.
struct GameServer {
    /// Чтение заказа обязано уложиться в 10 секунд от возврата игрока до экрана успеха, поэтому зависшее соединение бросаем рано.
    private static let getTimeout: TimeInterval = 4
    private static let postTimeout: TimeInterval = 15
    private static let maxBody = 64 * 1024

    struct Reply {
        /// 0: ответа не было.
        let status: Int
        var body: [String: Any]?

        var ok: Bool { status >= 200 && status < 300 }
    }

    private let base: String
    private let token: PlayerToken

    init(baseURL: URL, token: @escaping PlayerToken) {
        var base = baseURL.absoluteString
        while base.hasSuffix("/") { base.removeLast() }
        self.base = base
        self.token = token
    }

    func request(_ action: String, _ body: [String: String]) async -> Reply {
        let order = "/orders/" + Self.encode(body["orderId"] ?? "")
        do {
            switch action {
            case "create":
                return try await send("POST", "/orders") { ["productId": body["productId"] ?? ""] }
            case "pay":
                return try await send("POST", order + "/pay") { ["method": body["method"] ?? ""] }
            default:
                return try await send("GET", order, nil)
            }
        } catch {
            return Reply(status: 0, body: nil)
        }
    }

    func steps(_ steps: [[String: Any]]) async -> Int {
        let reply = try? await send("POST", "/steps") { ["sentAt": Int64(Date().timeIntervalSince1970 * 1000), "steps": steps] }
        return reply?.status ?? 0
    }

    private static func encode(_ part: String) -> String {
        let safe = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.~")
        return part.addingPercentEncoding(withAllowedCharacters: safe) ?? ""
    }

    private func send(_ method: String, _ path: String, _ body: (() -> [String: Any])?) async throws -> Reply {
        guard let pass = try await token() else { return Reply(status: 401, body: nil) }
        guard let url = URL(string: base + path) else { return Reply(status: 0, body: nil) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: body == nil ? Self.getTimeout : Self.postTimeout)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.setValue("Bearer " + pass, forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body())
        }
        let (data, response) = try await URLSession.shared.data(for: request, delegate: NoRedirect())
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if data.count > Self.maxBody { return Reply(status: 0, body: nil) }
        return Reply(status: status, body: (try? JSONSerialization.jsonObject(with: data)) as? [String: Any])
    }

    /// Пропуск игрока не должен уехать на чужой адрес вслед за редиректом.
    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}
