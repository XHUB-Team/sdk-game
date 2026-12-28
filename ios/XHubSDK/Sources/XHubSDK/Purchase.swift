/// Одна покупка: что известно о заказе от сервера игры и какой ответ из этого следует. Только главный поток.
@MainActor
final class Purchase {
    let server: GameServer
    let productId: String
    let display: Display
    let completion: (BuyResult) -> Void
    let steps: StepQueue

    private(set) var orderId: String?
    /// Состояние заказа из последнего ответа сервера игры: только по нему решается итог.
    private(set) var state: String?
    /// Ссылка, которую открыли игроку: страница оплаты или приложение банка.
    var pageURL: String?

    init(server: GameServer, productId: String, display: Display, completion: @escaping (BuyResult) -> Void) {
        self.server = server
        self.productId = productId
        self.display = display
        self.completion = completion
        steps = StepQueue(server: server)
    }

    /// Сервер игры ответил заказом. Запоздалое чтение прежнего заказа место нового не занимает.
    func saw(_ action: String, _ order: [String: Any]) {
        guard let id = order["orderId"] as? String, !id.isEmpty, let next = order["state"] as? String, !next.isEmpty else { return }
        if id == orderId {
            if isPaid { return }
        } else {
            if orderId != nil && action == "get" { return }
            pageURL = nil
        }
        orderId = id
        state = next
    }

    /// Исход известен, страница оплаты больше не нужна.
    var isOver: Bool { isPaid || state == "closed" || state == "refunded" }

    private var isPaid: Bool { state == "paid" || state == "delivered" }

    /// Итог по состоянию заказа. Слова панели нужны только для причины отказа и позднего платежа:
    /// «оплачено» без ответа сервера игры сюда не проходит.
    func result(_ sheet: SheetResult?) -> BuyResult {
        if isPaid { return BuyResult(status: .paid, orderId: orderId, reason: nil) }
        let failed = sheet?.status == "failed"
        let alive = state == "payment_pending" || sheet?.status == "pending"
        // Платёж есть, но ссылку игроку так и не показали: это отказ, а не ожидание.
        if alive && !(failed && pageURL == nil) { return BuyResult(status: .pending, orderId: orderId, reason: nil) }
        if failed { return BuyResult(status: .failed, orderId: orderId, reason: sheet?.reason ?? "UNKNOWN") }
        return BuyResult(status: .closed, orderId: orderId, reason: nil)
    }
}
