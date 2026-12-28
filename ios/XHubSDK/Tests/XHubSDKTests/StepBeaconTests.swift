@testable import XHubSDK
import XCTest

final class StepBeaconTests: XCTestCase {
    private static let path = "/p/11111111-2222-3333-4444-555555555555/step?s=sdk&e=link_opened"

    func testGoesOnlyToThePaymentHost() {
        XCTAssertTrue(StepBeacon.allowed("https://pay.x-hub.online" + Self.path))
        XCTAssertFalse(StepBeacon.allowed("http://pay.x-hub.online" + Self.path))
        XCTAssertFalse(StepBeacon.allowed("https://evil.example" + Self.path))
        XCTAssertFalse(StepBeacon.allowed("https://pay.x-hub.online/p/11111111-2222-3333-4444-555555555555/go"))
        XCTAssertFalse(StepBeacon.allowed(""))
    }

    /// Настоящий адрес X-Hub из теста не зовётся: запрос перехватывается до сети.
    func testIsAPostWithoutThePass() {
        Catcher.seen = expectation(description: "запрос ушёл")
        URLProtocol.registerClass(Catcher.self)
        defer { URLProtocol.unregisterClass(Catcher.self) }
        StepBeacon.send("https://pay.x-hub.online" + Self.path)
        waitForExpectations(timeout: 5)
        XCTAssertEqual(Catcher.request?.httpMethod, "POST")
        XCTAssertEqual(Catcher.request?.url?.absoluteString, "https://pay.x-hub.online" + Self.path)
        XCTAssertNil(Catcher.request?.value(forHTTPHeaderField: "Authorization"))
    }

    private final class Catcher: URLProtocol {
        static var request: URLRequest?
        static var seen: XCTestExpectation?

        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func stopLoading() {}

        override func startLoading() {
            Self.request = request
            client?.urlProtocol(self, didFailWithError: URLError(.cancelled))
            Self.seen?.fulfill()
        }
    }
}
