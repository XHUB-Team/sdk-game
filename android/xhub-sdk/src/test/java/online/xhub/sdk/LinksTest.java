package online.xhub.sdk;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class LinksTest {
    @Test
    public void opensOnlyPaymentAddressesOverHttps() {
        assertTrue(Links.isPayment("https://pay.x-hub.online/p/pay_1?lang=ru"));
        assertTrue(Links.isPayment("https://pay.x-hub.online:443/p/pay_1"));
        assertTrue(Links.isPayment("https://qr.nspk.ru/AS1A2B3C"));
        for (String foreign : new String[] {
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
                ""}) {
            assertFalse(foreign, Links.isPayment(foreign));
        }
    }

    @Test
    public void onlyTheSbpLinkGoesToTheBankApplication() {
        assertTrue(Links.isBank("https://qr.nspk.ru/AS1A2B3C"));
        assertFalse(Links.isBank("https://web.qr.nspk.ru/AS1A2B3C"));
        assertFalse(Links.isBank("https://pay.x-hub.online/p/pay_1"));
    }

    @Test
    public void bankApplicationLinksAreStrict() {
        assertTrue(Links.isBankApp("bank100000000111://qr.nspk.ru/AS1A2B3C"));
        assertTrue(Links.isBankApp("bank100000000004://qr.nspk.ru/AS1A2B3C?type=02&sum=17000&cur=RUB"));
        for (String foreign : new String[] {
                "https://qr.nspk.ru/AS1A2B3C",
                "bank10000000011://qr.nspk.ru/AS1",
                "bank1000000001111://qr.nspk.ru/AS1",
                "bank100000000111://evil.example/AS1",
                "bank100000000111://qr.nspk.ru.evil.example/AS1",
                "bank100000000111://qr.nspk.ru/",
                "bank100000000111://qr.nspk.ru/AS1/x",
                "bank100000000111://qr.nspk.ru/AS1?a=<b>",
                "bank100000000111://qr.nspk.ru/AS1#Intent;component=a/b;end",
                "bank100000000111://qr.nspk.ru/AS1\n",
                "intent://qr.nspk.ru/AS1#Intent;scheme=bank100000000111;end",
                "javascript:alert(1)",
                ""}) {
            assertFalse(foreign, Links.isBankApp(foreign));
        }
    }
}
