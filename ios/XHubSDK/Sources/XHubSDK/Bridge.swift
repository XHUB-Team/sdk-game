import Foundation

/// Чем панель закончила: то, что она прислала в closed.
struct SheetResult: Equatable {
    var status: String?
    var reason: String?

    static func failed(_ reason: String) -> SheetResult {
        SheetResult(status: "failed", reason: reason)
    }
}

/// Сообщения моста v1 между панелью и приложением.
enum Bridge {
    private static let maxLength = 16 * 1024

    enum Message: Equatable {
        case request(id: Int, action: String, body: [String: String])
        case openURL(String)
        case event(SheetEvent, step: String?)
        case closed(SheetResult)
    }

    /// Сообщение панели или nil, если форма чужая. Поля известных типов уже проверены.
    static func parse(_ json: String) -> Message? {
        guard json.utf8.count <= maxLength,
              let m = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any],
              m["v"] as? Int == 1 else { return nil }
        switch m["type"] as? String {
        case "request":
            guard let id = m["id"] as? Int, let action = m["action"] as? String,
                  let body = m["body"] as? [String: Any], let checked = fields(action, body) else { return nil }
            return .request(id: id, action: action, body: checked)
        case "open_url":
            return text(m, "url").map(Message.openURL)
        case "event":
            guard let event = m["event"] as? [String: Any] else { return nil }
            return .event(SheetEvent(event), step: text(m, "step"))
        case "closed":
            guard let result = m["result"] as? [String: Any] else { return nil }
            return .closed(SheetResult(status: result["status"] as? String, reason: result["reason"] as? String))
        default:
            return nil
        }
    }

    private static func fields(_ action: String, _ body: [String: Any]) -> [String: String]? {
        switch action {
        case "create":
            return text(body, "productId").map { ["productId": $0] }
        case "pay":
            guard let orderId = text(body, "orderId"), let method = text(body, "method"), method == "sbp" || method == "card" else { return nil }
            return ["orderId": orderId, "method": method]
        case "get":
            return text(body, "orderId").map { ["orderId": $0] }
        default:
            return nil
        }
    }

    private static func text(_ object: [String: Any], _ name: String) -> String? {
        guard let value = object[name] as? String, !value.isEmpty else { return nil }
        return value
    }

    static func message(_ type: String, _ fields: [String: Any] = [:]) -> String {
        var message = fields
        message["v"] = 1
        message["type"] = type
        // Значения приходят из разбора JSON и из строк, поэтому объект всегда сериализуется.
        let data = try! JSONSerialization.data(withJSONObject: message)
        return String(decoding: data, as: UTF8.self)
    }

    static func open(productId: String, display: Display, orderId: String?) -> String {
        let shown: [String: String?] = ["title": display.title, "description": display.description, "icon": display.icon]
        var fields: [String: Any] = ["productId": productId, "display": shown.compactMapValues { $0 }]
        if let orderId { fields["orderId"] = orderId }
        return message("open", fields)
    }

    static func reply(_ id: Int, _ reply: GameServer.Reply) -> String {
        var fields: [String: Any] = ["id": id, "ok": reply.ok, "body": reply.body ?? NSNull()]
        if reply.status != 0 { fields["status"] = reply.status }
        return message("reply", fields)
    }
}
