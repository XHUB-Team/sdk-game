@testable import XHubSDK
import XCTest

/// Те же случаи, что в android/xhub-sdk/src/test/java/online/xhub/sdk/LinksTest.java.
final class LinksTests: XCTestCase {
    func testOpensOnlyPaymentAddressesOverHttps() {
        XCTAssertTrue(Links.isPayment("https://pay.x-hub.online/p/pay_1?lang=ru"))
        XCTAssertTrue(Links.isPayment("https://pay.x-hub.online:443/p/pay_1"))
        XCTAssertTrue(Links.isPayment("https://qr.nspk.ru/AS1A2B3C"))
        let foreign = [
            "http://pay.x-hub.online/p/1",
            "https://pay.x-hub.online.evil.example/p/1",
            "https://evil.example/pay.x-hub.online",
            "https://pay.x-hub.online@evil.example/p/1",
            "https://evil.example\\@pay.x-hub.online/p/1",
            "https://pay.x-hub.online:8443/p/1",
            "https://user:pass@pay.x-hub.online/p/1",
            "javascript:alert(1)",
            "intent://pay.x-hub.online/#Intent;scheme=https;end",
            "file:///data/data/x",
            "https:pay.x-hub.online",
            "",
        ]
        for url in foreign { XCTAssertFalse(Links.isPayment(url), url) }
    }

    func testOnlyTheSbpLinkGoesToTheBankApplication() {
        XCTAssertTrue(Links.isBank("https://qr.nspk.ru/AS1A2B3C"))
        XCTAssertFalse(Links.isBank("https://web.qr.nspk.ru/AS1A2B3C"))
        XCTAssertFalse(Links.isBank("https://pay.x-hub.online/p/pay_1"))
    }

    func testBankApplicationLinksAreStrict() {
        XCTAssertTrue(Links.isBankApp("bank100000000111://qr.nspk.ru/AS1A2B3C"))
        XCTAssertTrue(Links.isBankApp("bank100000000004://qr.nspk.ru/AS1A2B3C?type=02&sum=17000&cur=RUB"))
        let foreign = [
            "https://qr.nspk.ru/AS1A2B3C",
            "bank10000000011://qr.nspk.ru/AS1",
            "bank1000000001111://qr.nspk.ru/AS1",
            "bank100000000111://evil.example/AS1",
            "bank100000000111://qr.nspk.ru.evil.example/AS1",
            "bank100000000111://qr.nspk.ru/",
            "bank100000000111://qr.nspk.ru/AS1/x",
            "bank100000000111://qr.nspk.ru/AS1?a=<b>",
            "bank100000000111://qr.nspk.ru/AS1\n",
            "javascript:alert(1)",
            "",
        ]
        for url in foreign { XCTAssertFalse(Links.isBankApp(url), url) }
    }
}
