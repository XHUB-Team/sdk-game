package online.xhub.sdk;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

/** Какие ссылки оплаты SDK открывает. Список тот же, что в src/web/urls.ts, их сверяет android/links.test.ts. */
final class Links {
    private static final String BANK_HOST = "qr.nspk.ru";
    static final List<String> HOSTS = Arrays.asList(
            "pay.x-hub.online",
            "api.x-hub.online",
            "api2.x-hub.online",
            "api3.x-hub.online",
            "app.x-hub.online",
            BANK_HOST,
            "web.qr.nspk.ru");

    private static final Pattern BANK_APP = Pattern.compile("bank\\d{12}://qr\\.nspk\\.ru/[A-Za-z0-9]{1,64}(\\?[A-Za-z0-9=&._-]*)?");

    private Links() {}

    static boolean isPayment(String url) {
        return HOSTS.contains(host(url));
    }

    /** Ссылка СБП: её открывает приложение банка, если оно есть. */
    static boolean isBank(String url) {
        return BANK_HOST.equals(host(url));
    }

    /** Ссылка СБП со схемой одного банка: её открывает только его приложение. */
    static boolean isBankApp(String url) {
        return BANK_APP.matcher(url).matches();
    }

    /** Строгий разбор java.net.URI: обратная черта и пробел, которые браузеры понимают по-разному, дают отказ. */
    private static String host(String url) {
        try {
            URI u = new URI(url);
            boolean plain = u.getRawUserInfo() == null && (u.getPort() == -1 || u.getPort() == 443);
            return "https".equals(u.getScheme()) && plain && u.getHost() != null ? u.getHost() : "";
        } catch (URISyntaxException e) {
            return "";
        }
    }
}
