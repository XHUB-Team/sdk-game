@testable import XHubSDK
import WebKit
import XCTest

@MainActor
final class PurchaseTests: XCTestCase {
    private func purchase(_ states: String...) -> Purchase {
        let server = GameServer(baseURL: URL(string: "https://game.example/api")!) { "player" }
        let purchase = Purchase(server: server, productId: "gems", display: Display(title: "Gems", description: "")) { _ in }
        for state in states { purchase.saw("get", ["orderId": "o1", "state": state]) }
        return purchase
    }

    func testPaidComesOnlyFromTheGameServer() {
        XCTAssertEqual(purchase("payment_pending", "paid").result(nil).status, .paid)
        XCTAssertEqual(purchase("delivered").result(nil).status, .paid)
        XCTAssertEqual(purchase("new").result(SheetResult(status: "paid")).status, .closed)
    }

    func testPaidIsNotTakenBack() {
        XCTAssertEqual(purchase("paid", "payment_pending").result(nil).status, .paid)
    }

    func testALivePaymentIsPending() {
        let pending = purchase("payment_pending")
        pending.pageURL = "https://pay.x-hub.online/p/1"
        XCTAssertEqual(pending.result(nil), BuyResult(status: .pending, orderId: "o1", reason: nil))
        XCTAssertEqual(purchase("closed").result(SheetResult(status: "pending")).status, .pending)
    }

    func testAPaymentThePlayerNeverSawFails() {
        XCTAssertEqual(purchase("payment_pending").result(.failed("BAD_PAYMENT_URL")),
                       BuyResult(status: .failed, orderId: "o1", reason: "BAD_PAYMENT_URL"))
    }

    func testAClosedOrderAndNoOrderAtAll() {
        XCTAssertEqual(purchase("closed").result(SheetResult(status: "closed")).status, .closed)
        XCTAssertEqual(purchase().result(nil), BuyResult(status: .closed, orderId: nil, reason: nil))
    }

    func testTheGameSeesTheSameStatusesAsOnAndroid() {
        let all: [BuyResult.Status] = [.paid, .pending, .closed, .failed]
        XCTAssertEqual(all.map(\.rawValue), ["PAID", "PENDING", "CLOSED", "FAILED"])
    }

    func testALateReadOfTheFormerOrderDoesNotReplaceTheNewOne() {
        let purchase = purchase("payment_pending")
        purchase.saw("create", ["orderId": "o2", "state": "new"])
        purchase.saw("get", ["orderId": "o1", "state": "paid"])
        XCTAssertEqual(purchase.orderId, "o2")
        XCTAssertEqual(purchase.result(nil).status, .closed)
    }

    func testStepsGoToTheGameServerWithThePassAndWithoutPaid() async throws {
        let game = GameNetwork.start()
        defer { GameNetwork.stop() }
        let sheet = SheetViewController(purchase: purchase())
        let before = Int64(Date().timeIntervalSince1970 * 1000)
        for type in ["sheet_opened", "paid", "closed"] { sheet.say(type) }
        try await game.waitForSteps(["sheet_opened", "closed"])
        for request in game.stepRequests {
            XCTAssertEqual(request.method, "POST")
            XCTAssertEqual(request.url, "https://game.example/api/steps")
            XCTAssertEqual(request.authorization, "Bearer player")
            XCTAssertGreaterThanOrEqual(request.body["sentAt"] as? Int64 ?? 0, before)
        }
        XCTAssertEqual(game.taken.first?["attemptId"] as? String, "a1")
    }

    func testALostStepTravelsWithTheNextOneInOrder() async throws {
        for lost in [0, 429, 500] {
            let game = GameNetwork.start()
            defer { GameNetwork.stop() }
            game.stepsStatus = lost
            let sheet = SheetViewController(purchase: purchase())
            sheet.say("sheet_opened")
            try await game.wait { game.stepRequests.count == 1 }
            try await Task.sleep(nanoseconds: 300_000_000)
            XCTAssertEqual(game.stepRequests.count, 1, "без нового шага повтора нет")
            game.stepsStatus = 204
            sheet.say("order_shown")
            try await game.wait { game.stepRequests.count == 2 }
            XCTAssertEqual(game.stepRequests[1].types, ["sheet_opened", "order_shown"], "\(lost)")
        }
    }

    func testAnOldServerWithoutStepsDropsThemAndSellsAsBefore() async throws {
        let game = GameNetwork.start()
        defer { GameNetwork.stop() }
        game.stepsStatus = 404
        let purchase = purchase()
        let sheet = SheetViewController(purchase: purchase)
        sheet.say("sheet_opened")
        try await game.wait { game.stepRequests.count == 1 }
        try await Task.sleep(nanoseconds: 100_000_000)
        sheet.say("order_shown")
        try await game.wait { game.stepRequests.count == 2 }
        XCTAssertEqual(game.stepRequests[1].types, ["order_shown"])
        let paid = await purchase.server.request("pay", ["orderId": "o1", "method": "card"])
        XCTAssertTrue(paid.ok)
    }

    func testAHangingStepDoesNotHoldThePayment() async throws {
        let game = GameNetwork.start()
        defer { GameNetwork.stop() }
        game.stepsStatus = nil
        let purchase = purchase()
        let sheet = SheetViewController(purchase: purchase)
        sheet.say("order_shown")
        try await game.wait { game.stepRequests.count == 1 }
        sheet.say("pay_started")
        let asked = Date()
        let paid = await purchase.server.request("pay", ["orderId": "o1", "method": "card"])
        XCTAssertTrue(paid.ok)
        XCTAssertLessThan(Date().timeIntervalSince(asked), 3)
        XCTAssertEqual(game.stepRequests.count, 1, "второй запрос шагов ждёт первый")
        game.release()
        try await game.wait { game.stepRequests.count == 2 }
        XCTAssertEqual(game.stepRequests[1].types, ["pay_started"])
    }
}

private extension SheetViewController {
    final class Said: WKScriptMessage {
        private let json: String
        init(_ json: String) { self.json = json }
        override var body: Any { json }
    }

    func say(_ type: String) {
        let json = #"{"v":1,"type":"event","event":{"type":"\#(type)","productId":"gems","attemptId":"a1","at":1797980000000}}"#
        userContentController(WKUserContentController(), didReceive: Said(json))
    }
}

private final class GameNetwork: URLProtocol {
    struct Seen {
        let method: String?
        let url: String?
        let authorization: String?
        let body: [String: Any]
        var steps: [[String: Any]] { body["steps"] as? [[String: Any]] ?? [] }
        var types: [String] { steps.compactMap { $0["type"] as? String } }
    }

    final class Game {
        private let lock = NSLock()
        private var seen: [Seen] = []
        private var status: Int? = 204
        private var hanging: (() -> Void)?

        var stepsStatus: Int? {
            get { lock.withLock { status } }
            set { lock.withLock { status = newValue } }
        }
        var stepRequests: [Seen] { lock.withLock { seen } }
        var taken: [[String: Any]] { stepRequests.flatMap(\.steps) }

        func hang(_ answer: @escaping () -> Void) { lock.withLock { hanging = answer } }

        func release() {
            stepsStatus = 204
            lock.withLock { hanging }?()
        }

        func add(_ request: Seen) { lock.withLock { seen.append(request) } }

        @MainActor
        func wait(_ done: () -> Bool) async throws {
            let deadline = Date().addingTimeInterval(5)
            while !done() {
                if Date() > deadline { return XCTFail("не дождались: \(stepRequests.map(\.types))") }
                try await Task.sleep(nanoseconds: 10_000_000)
            }
        }

        @MainActor
        func waitForSteps(_ types: [String]) async throws {
            try await wait { self.taken.count >= types.count }
            XCTAssertEqual(taken.compactMap { $0["type"] as? String }, types)
        }
    }

    private static var game = Game()

    static func start() -> Game {
        game = Game()
        URLProtocol.registerClass(GameNetwork.self)
        return game
    }

    static func stop() { URLProtocol.unregisterClass(GameNetwork.self) }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "game.example" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard request.url?.lastPathComponent == "steps" else {
            return answer(200, #"{"orderId":"o1","state":"payment_pending"}"#)
        }
        let game = Self.game
        let status = game.stepsStatus
        if status == nil { game.hang { self.answer(204, "") } }
        game.add(Seen(method: request.httpMethod, url: request.url?.absoluteString,
                      authorization: request.value(forHTTPHeaderField: "Authorization"), body: sentBody()))
        switch status {
        case nil: return
        case 0: client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
        case let status?: answer(status, "")
        }
    }

    private func answer(_ status: Int, _ body: String) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    private func sentBody() -> [String: Any] {
        guard let stream = request.httpBodyStream else { return [:] }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var chunk = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = stream.read(&chunk, maxLength: chunk.count)
            guard count > 0 else { break }
            data.append(contentsOf: chunk[0..<count])
        }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }
}
