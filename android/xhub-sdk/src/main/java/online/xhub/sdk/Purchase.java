package online.xhub.sdk;

import android.app.Application;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import org.json.JSONObject;

/**
 * Одна покупка: что известно о заказе от сервера игры и какой ответ из этого следует. Живёт, пока игра не получила
 * ответ, и дольше панели: ту закрывает сама система, когда игрок возвращается в игру через иконку (активность движка
 * стоит singleTask). Страница банка ждёт здесь, а панель поднимается снова. Только главный поток.
 */
final class Purchase implements PagePanel.Host {
    /** Покупка, панель которой сейчас открыта. Вторая рядом не начинается. */
    static Purchase current;

    final GameServer server;
    final String productId;
    final Display display;
    private final Callback callback;
    final StepQueue steps;

    String attemptId;
    String orderId;
    /** Состояние заказа из последнего ответа сервера игры: только по нему решается итог. */
    String state;
    /** Ссылка, которую открыли игроку: страница оплаты или приложение банка. */
    String pageUrl;
    /** Страница оплаты текущей ссылки: раскрытая или свёрнутая игроком. */
    PagePanel page;
    /** Панели нет, хотя ответа игра не получила. */
    boolean lost;
    private boolean settled;
    private GameWatch watch;

    Purchase(GameServer server, String productId, Display display, Callback callback) {
        this.server = server;
        this.productId = productId;
        this.display = display;
        this.callback = callback;
        this.steps = new StepQueue(server);
    }

    /** Сервер игры ответил заказом. Запоздалое чтение прежнего заказа место нового не занимает. */
    void saw(String action, JSONObject order) {
        String id = order.optString("orderId");
        String next = order.optString("state");
        if (id.isEmpty() || next.isEmpty()) return;
        if (id.equals(orderId)) {
            if (paid()) return;
        } else {
            if (orderId != null && "get".equals(action)) return;
            pageUrl = null;
        }
        orderId = id;
        state = next;
    }

    /** Следить за активностью игры, которая покупает: по ней панель узнаёт, что игрок снова в игре. */
    void watch(Application app, String gameClass) {
        watch = new GameWatch(app, gameClass, this);
    }

    /** Панели больше нет. Ответа не было, значит закрыл её не игрок, и она вернётся вместе с игрой. */
    void sheetGone() {
        if (settled) return;
        if (watch.closed) {
            settle(null);
            return;
        }
        lost = true;
        if (page != null) page.detach(this);
        reopen();
    }

    /** Игра на экране, а панели нет: поднять её, если покупка ещё идёт. */
    void reopen() {
        if (!lost || watch.shown == null) return;
        lost = false;
        watch.shown.startActivity(new Intent(watch.shown, SheetActivity.class));
    }

    /** Страница отработала: вернулась в игру, заказ закончился или она упала. Повторное открытие загрузит её заново. */
    void dropPage() {
        PagePanel done = page;
        page = null;
        if (done != null) done.close();
    }

    boolean isReturn(Uri uri) {
        return PaymentPage.isReturn(uri) || server.isReturn(uri);
    }

    // Хозяин страницы, пока панели нет.

    @Override
    public void onPageFolded() {}

    /** Новая панель и так откроет заказ как вернувшийся и спросит его сразу. */
    @Override
    public void onPageReturned() {}

    @Override
    public void onPageLost() {
        dropPage();
    }

    /** Приложение банка отсюда не открыть: игры на экране нет, и система запуск не пустит. */
    @Override
    public boolean takes(Uri uri) {
        if (isReturn(uri)) dropPage();
        return isReturn(uri) || !SheetActivity.isWeb(uri);
    }

    /** Исход известен, страница оплаты больше не нужна. */
    boolean over() {
        return paid() || "closed".equals(state) || "refunded".equals(state);
    }

    private boolean paid() {
        return "paid".equals(state) || "delivered".equals(state);
    }

    /**
     * Итог по состоянию заказа. Слова панели нужны только для причины отказа и позднего платежа:
     * «оплачено» без ответа сервера игры сюда не проходит.
     */
    BuyResult result(JSONObject sheet) {
        if (sheet == null) sheet = new JSONObject();
        if (paid()) return new BuyResult(BuyResult.Status.PAID, orderId, null);
        boolean failed = "failed".equals(sheet.optString("status"));
        boolean alive = "payment_pending".equals(state) || "pending".equals(sheet.optString("status"));
        // Платёж есть, но ссылку игроку так и не показали: это отказ, а не ожидание.
        if (alive && !(failed && pageUrl == null)) return new BuyResult(BuyResult.Status.PENDING, orderId, null);
        if (failed) return new BuyResult(BuyResult.Status.FAILED, orderId, sheet.optString("reason", "UNKNOWN"));
        return new BuyResult(BuyResult.Status.CLOSED, orderId, null);
    }

    /** Отдать ответ игре. После смерти процесса отдавать некому: игра при запуске спрашивает свой сервер. */
    void settle(JSONObject sheet) {
        if (settled) return;
        settled = true;
        if (current == this) current = null;
        watch.stop();
        if (page != null) page.destroy();
        page = null;
        if (callback != null) callback.onResult(result(sheet));
    }

    void save(Bundle out) {
        out.putString("server", server.baseUrl);
        out.putString("token", server.lastToken);
        out.putString("productId", productId);
        out.putString("title", display.title);
        out.putString("description", display.description);
        // Большая data-картинка не помещается в снимок активности: сохраняется только https или до 64 КБ.
        String icon = display.icon;
        if (icon != null && (icon.startsWith("https://") || icon.length() <= 64 * 1024)) out.putString("icon", icon);
        out.putString("attemptId", attemptId);
        out.putString("orderId", orderId);
        out.putString("state", state);
        out.putString("pageUrl", pageUrl);
        out.putString("game", watch.gameClass);
    }

    /** Процесс умер, пока игрок был в банке: игра ещё не настроила SDK, поэтому адрес и пропуск берутся из снимка. */
    static Purchase restore(Bundle saved, Application app) {
        String token = saved.getString("token");
        GameServer server = new GameServer(saved.getString("server"), () -> token);
        Display display = new Display(saved.getString("title"), saved.getString("description"), saved.getString("icon"));
        Purchase p = new Purchase(server, saved.getString("productId"), display, null);
        p.attemptId = saved.getString("attemptId");
        p.orderId = saved.getString("orderId");
        p.state = saved.getString("state");
        p.pageUrl = saved.getString("pageUrl");
        p.watch(app, saved.getString("game"));
        return p;
    }
}
