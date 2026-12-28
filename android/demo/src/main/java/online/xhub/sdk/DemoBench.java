package online.xhub.sdk;

/**
 * Лежит в пакете SDK: у примера сервера на компьютере нет TLS, а configure требует https. Настоящая игра обойти эту
 * проверку не может и зовёт XHubPay.configure с адресом https.
 */
public final class DemoBench {
    private DemoBench() {}

    public static void configure(String serverUrl, PlayerToken token) {
        XHubPay.server = new GameServer(serverUrl, token);
    }
}
