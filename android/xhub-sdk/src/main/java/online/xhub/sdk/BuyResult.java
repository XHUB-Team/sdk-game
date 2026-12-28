package online.xhub.sdk;

/** Итог покупки. Товар выдаёт сервер игры по своему заказу, а не игра по этому ответу. */
public final class BuyResult {
    public enum Status {
        /** Сервер игры видит заказ оплаченным. */
        PAID,
        /** Денег не будет: игрок передумал до оплаты или заказ закрыт. */
        CLOSED,
        /** Платёж создан и ещё может пройти: спросите сервер позже. Повторная покупка создаёт новый заказ. */
        PENDING,
        /** Покупка не состоялась по причине из reason. */
        FAILED
    }

    public final Status status;
    /** Заказ сервера игры или null, если до заказа не дошло. */
    public final String orderId;
    /** Код причины для FAILED, иначе null. */
    public final String reason;

    BuyResult(Status status, String orderId, String reason) {
        this.status = status;
        this.orderId = orderId;
        this.reason = reason;
    }
}
