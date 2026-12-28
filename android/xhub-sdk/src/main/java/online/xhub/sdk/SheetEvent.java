package online.xhub.sdk;

import org.json.JSONObject;

/** Шаг окна: что сделал игрок. Исхода здесь нет, исход это ответ buy и сервер игры. */
public final class SheetEvent {
    /** sheet_opened, order_shown, method_chosen, pay_started, link_opened, returned, paid, closed. */
    public final String type;
    public final String productId;
    public final String attemptId;
    /** null, пока заказа нет. */
    public final String orderId;
    /** Часы телефона, мс. */
    public final long at;
    /** sbp, card или null. */
    public final String method;
    /** Только у closed: экран, на котором закрыли. */
    public final String screen;

    SheetEvent(JSONObject e) {
        type = e.optString("type");
        productId = e.optString("productId");
        attemptId = e.optString("attemptId");
        orderId = e.has("orderId") ? e.optString("orderId") : null;
        at = e.optLong("at");
        method = e.has("method") ? e.optString("method") : null;
        screen = e.has("screen") ? e.optString("screen") : null;
    }
}
