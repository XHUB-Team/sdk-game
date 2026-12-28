@testable import XHubSDK
import XCTest

final class BridgeTests: XCTestCase {
    func testReadsTheMessagesOfTheSheet() {
        XCTAssertEqual(Bridge.parse(#"{"v":1,"type":"request","id":3,"action":"pay","body":{"orderId":"o1","method":"card"}}"#),
                       .request(id: 3, action: "pay", body: ["orderId": "o1", "method": "card"]))
        XCTAssertEqual(Bridge.parse(#"{"v":1,"type":"open_url","url":"https://pay.x-hub.online/p/1"}"#),
                       .openURL("https://pay.x-hub.online/p/1"))
        XCTAssertEqual(Bridge.parse(#"{"v":1,"type":"closed","result":{"status":"pending"}}"#),
                       .closed(SheetResult(status: "pending")))
    }

    func testReadsTheStepOfTheSheet() {
        let message = #"{"v":1,"type":"event","event":{"type":"link_opened","productId":"gems","attemptId":"a1","orderId":"o1","at":1797980000000,"method":"card"},"step":"https://pay.x-hub.online/s"}"#
        guard case let .event(event, step) = Bridge.parse(message) else { return XCTFail("не разобрано") }
        XCTAssertEqual(event.type, "link_opened")
        XCTAssertEqual(event.productId, "gems")
        XCTAssertEqual(event.attemptId, "a1")
        XCTAssertEqual(event.orderId, "o1")
        XCTAssertEqual(event.at, 1_797_980_000_000)
        XCTAssertEqual(event.method, "card")
        XCTAssertNil(event.screen)
        XCTAssertEqual(step, "https://pay.x-hub.online/s")

        guard case let .event(closed, none) = Bridge.parse(#"{"v":1,"type":"event","event":{"type":"closed","productId":"gems","at":1,"screen":"banks"}}"#)
        else { return XCTFail("не разобрано") }
        XCTAssertEqual(closed.screen, "banks")
        XCTAssertNil(closed.orderId)
        XCTAssertNil(none)
    }

    func testAStepGoesToTheGameServerAsTheSheetSentIt() {
        for event in [
            #"{"type":"sheet_opened","productId":"gems","attemptId":"a1","at":1797980000000}"#,
            #"{"type":"link_opened","productId":"gems","attemptId":"a1","orderId":"o1","at":1797980000000,"method":"card"}"#,
            #"{"type":"closed","productId":"gems","attemptId":"a1","orderId":"o1","at":1797980000000,"screen":"banks-all"}"#,
        ] {
            guard case let .event(parsed, _) = Bridge.parse(#"{"v":1,"type":"event","event":"# + event + "}") else { return XCTFail(event) }
            XCTAssertEqual(parsed.fields as NSDictionary, object(event) as NSDictionary)
        }
    }

    func testDropsForeignShapes() {
        let foreign = [
            "",
            "[]",
            #"{"v":2,"type":"open_url","url":"https://x"}"#,
            #"{"v":1,"type":"open_url","url":""}"#,
            #"{"v":1,"type":"request","id":1,"action":"pay","body":{"orderId":"o1","method":"cash"}}"#,
            #"{"v":1,"type":"request","id":1,"action":"delete","body":{}}"#,
            #"{"v":1,"type":"event"}"#,
            #"{"v":1,"type":"closed"}"#,
            #"{"v":1,"type":"paid","orderId":"o1"}"#,
        ]
        for json in foreign { XCTAssertNil(Bridge.parse(json), json) }
    }

    func testWritesBackAndOpenFailed() {
        for type in ["back", "open_failed", "resume"] {
            XCTAssertEqual(object(Bridge.message(type)) as NSDictionary, ["v": 1, "type": type] as NSDictionary)
        }
    }

    func testOpenCarriesTheProductImageAndTheOrder() {
        let plain = object(Bridge.open(productId: "gems", display: Display(title: "Gems", description: ""), orderId: nil))
        XCTAssertNil(plain["orderId"])
        XCTAssertEqual(plain["display"] as? [String: String], ["title": "Gems", "description": ""])

        let full = object(Bridge.open(productId: "gems", display: Display(title: "Gems", description: "Bag", icon: "data:image/png;base64,AA/+"),
                                      orderId: "o1"))
        XCTAssertEqual(full["orderId"] as? String, "o1")
        XCTAssertEqual((full["display"] as? [String: String])?["icon"], "data:image/png;base64,AA/+")
    }

    private func object(_ json: String) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any] ?? [:]
    }
}
