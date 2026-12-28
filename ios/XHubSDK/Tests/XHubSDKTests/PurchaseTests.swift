@testable import XHubSDK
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
}
