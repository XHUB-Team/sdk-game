package online.xhub.sdk;

import android.app.Activity;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

/** Вход в SDK: один раз настроить, дальше покупать одной командой. Оба вызова можно делать из любого потока. */
public final class XHubPay {
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    static volatile GameServer server;
    static volatile SheetEvents events;

    private XHubPay() {}

    /** serverUrl: адрес сервера игры, у которого есть /orders. X-Hub и его ключи игре не нужны. */
    public static void configure(String serverUrl, PlayerToken token) {
        if (!serverUrl.startsWith("https://")) throw new IllegalArgumentException("serverUrl must be https: " + serverUrl);
        server = new GameServer(serverUrl, token);
    }

    /** Шаги окна для аналитики игры. null снимает. */
    public static void onEvent(SheetEvents listener) {
        events = listener;
    }

    public static void buy(Activity activity, String productId, Display display, Callback callback) {
        MAIN.post(() -> start(activity, productId, display, callback));
    }

    private static void start(Activity activity, String productId, Display display, Callback callback) {
        GameServer server = XHubPay.server;
        if (server == null) {
            callback.onResult(new BuyResult(BuyResult.Status.FAILED, null, "NOT_CONFIGURED"));
            return;
        }
        Purchase previous = Purchase.current;
        if (previous != null && !previous.lost) {
            callback.onResult(new BuyResult(BuyResult.Status.FAILED, null, "BUSY"));
            return;
        }
        if (previous != null) previous.settle(null);
        Purchase.current = new Purchase(server, productId, display, callback);
        Purchase.current.watch(activity.getApplication(), activity.getClass().getName());
        activity.startActivity(new Intent(activity, SheetActivity.class));
    }
}
