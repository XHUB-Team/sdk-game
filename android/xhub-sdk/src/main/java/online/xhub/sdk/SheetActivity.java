package online.xhub.sdk;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * Панель оплаты поверх игры: прозрачное окно с WebView, страница из assets, мост v1. Платёжная страница открывается
 * в этой же панели, в своём WebView без моста (PagePanel).
 */
public final class SheetActivity extends Activity implements PagePanel.Host {
    static final String PAGE = "file:///android_asset/xhub/sheet.html";
    private static final List<String> PAGE_SCHEMES = Arrays.asList("https", "http", "about", "blob", "data");

    static Executor network = Executors.newCachedThreadPool();

    private Purchase purchase;
    private FrameLayout root;
    private WebView web;
    private boolean ready;
    private boolean closing;
    private long launchedAt = -1_000;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (Purchase.current == null && saved != null) Purchase.current = Purchase.restore(saved, getApplication());
        purchase = Purchase.current;
        if (purchase == null) {
            finish();
            return;
        }
        purchase.lost = false;
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        try {
            showPage();
        } catch (RuntimeException e) {
            // На устройстве нет WebView или его прямо сейчас обновляет магазин.
            end(Bridge.failed("WEBVIEW_MISSING"));
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void showPage() {
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        // Здесь панель помнит банк прошлого раза (src/web/banks.ts).
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setWebViewClient(new Page());
        web.addJavascriptInterface(new Host(), "XHubHost");
        root = new FrameLayout(this);
        root.addView(web);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT < 30) return insets;
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            int keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
            // Ищут банк: панель встаёт над клавиатурой. Страница оплаты двигает себя сама.
            v.setPadding(bars.left, bars.top, bars.right, pageOpen() ? bars.bottom : Math.max(bars.bottom, keyboard));
            if (purchase.page != null) purchase.page.setKeyboard(Math.max(0, keyboard - bars.bottom));
            return WindowInsets.CONSUMED;
        });
        setContentView(root);
        web.loadUrl(PAGE);
        if (purchase.page != null) {
            purchase.page.attach(root, this, this);
            hideSheet(pageOpen());
        }
    }

    /** Игрок снова в игре, откуда бы он ни вернулся. Пока его не было, таймеров нет: система вправе заморозить игру. */
    @Override
    protected void onResume() {
        super.onResume();
        askNow();
    }

    /** Спросить заказ сейчас. Дальше частоту держит панель: раз в секунду, потом реже (src/web/flow.ts, resume). */
    private void askNow() {
        if (ready && purchase.pageUrl != null) deliver(Bridge.message("resume"));
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (purchase != null) purchase.save(out);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (purchase == null) return;
        purchase.sheetGone();
        if (web != null) web.destroy();
        web = null;
    }

    @Override
    public void onBackPressed() {
        back();
    }

    /** Панель шагает назад или закрывается сама, со своим движением. Второе нажатие закрывает её, если страница не отвечает. */
    private void back() {
        if (pageOpen()) {
            purchase.page.back();
            return;
        }
        if (!ready || closing) {
            end(null);
            return;
        }
        closing = true;
        web.evaluateJavascript(script(Bridge.message("back")), stepped -> {
            if ("true".equals(stepped)) closing = false;
        });
    }

    private void end(JSONObject sheet) {
        purchase.settle(sheet);
        finish();
    }

    private void deliver(JSONObject message) {
        if (web != null) web.evaluateJavascript(script(message), null);
    }

    private static String script(JSONObject message) {
        return "window.XHubSheet.deliver(" + message + ")";
    }

    void onMessage(String json) {
        JSONObject m = Bridge.parse(json);
        if (m == null || web == null) return;
        switch (m.optString("type")) {
            case "request":
                request(m.optInt("id"), m.optString("action"), m.optJSONObject("body"));
                break;
            case "open_url":
                openPage(m.optString("url"));
                break;
            case "event":
                report(m.optJSONObject("event"), m.optString("step"));
                break;
            default:
                end(m.optJSONObject("result"));
        }
    }

    /** Шаг окна: серверу игры, игре и в воронку X-Hub. Ошибка игры или сети покупку не трогает. */
    private void report(JSONObject event, String step) {
        if (purchase.attemptId == null && event.has("attemptId")) purchase.attemptId = event.optString("attemptId");
        purchase.steps.add(event);
        SheetEvents listener = XHubPay.events;
        if (listener != null) {
            try {
                listener.onEvent(new SheetEvent(event));
            } catch (RuntimeException e) {
                Log.w("XHubPay", "onEvent", e);
            }
        }
        if (StepBeacon.allowed(step)) network.execute(() -> StepBeacon.send(step));
    }

    private void openPage(String url) {
        if (Links.isBankApp(url)) {
            openBankApp(url);
            return;
        }
        if (!Links.isPayment(url)) {
            end(Bridge.failed("BAD_PAYMENT_URL"));
            return;
        }
        if (purchase.page != null && url.equals(purchase.pageUrl)) {
            purchase.page.rise();
            hideSheet(true);
            return;
        }
        // Второе нажатие, пока приложение банка открывается, второй не заводит.
        if (SystemClock.elapsedRealtime() - launchedAt < 1_000) return;
        purchase.dropPage();
        purchase.pageUrl = url;
        if (PaymentPage.openBank(this, url)) {
            launchedAt = SystemClock.elapsedRealtime();
            return;
        }
        try {
            PagePanel next = new PagePanel(this, this);
            next.open(url);
            root.addView(next);
            purchase.page = next;
            hideSheet(true);
        } catch (RuntimeException e) {
            // WebView для страницы не создался, а браузер мы не открываем.
            purchase.pageUrl = null;
            end(Bridge.failed("WEBVIEW_MISSING"));
        }
    }

    /** Приложения банка нет: панель снова покажет банки, платёж тот же. */
    private void openBankApp(String url) {
        if (SystemClock.elapsedRealtime() - launchedAt < 1_000) return;
        if (!PaymentPage.openBankApp(this, url)) {
            deliver(Bridge.message("open_failed"));
            return;
        }
        purchase.dropPage();
        purchase.pageUrl = url;
        launchedAt = SystemClock.elapsedRealtime();
    }

    private boolean pageOpen() {
        return purchase.page != null && purchase.page.isOpen();
    }

    /** Экранный диктор не читает ожидание, закрытое страницей. */
    private void hideSheet(boolean hide) {
        web.setImportantForAccessibility(hide ? View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS : View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    /** Панель снова видна: сразу спросить заказ. */
    @Override
    public void onPageFolded() {
        hideSheet(false);
        askNow();
    }

    @Override
    public void onPageReturned() {
        askNow();
    }

    @Override
    public void onPageLost() {
        purchase.dropPage();
    }

    @Override
    public boolean takes(Uri uri) {
        if (purchase.isReturn(uri)) {
            purchase.dropPage();
            return true;
        }
        if (isWeb(uri)) return false;
        PaymentPage.openApplication(this, uri);
        return true;
    }

    /** Адрес, который открывает сама страница, а не приложение. */
    static boolean isWeb(Uri uri) {
        return uri.getScheme() == null || PAGE_SCHEMES.contains(uri.getScheme());
    }

    private void request(int id, String action, JSONObject body) {
        network.execute(() -> {
            GameServer.Reply reply = purchase.server.request(action, body);
            runOnUiThread(() -> {
                try {
                    if (reply.ok() && reply.body != null) {
                        purchase.saw(action, reply.body);
                        // Страницу сервер отдаёт на pay; после перезапуска панель знает заказ только из get.
                        if (purchase.pageUrl != null && Links.isPayment(purchase.pageUrl) && !reply.body.has("paymentUrl")) reply.body.put("paymentUrl", purchase.pageUrl);
                    }
                    deliver(Bridge.reply(id, reply));
                    if (purchase.over()) purchase.dropPage();
                } catch (JSONException e) {
                    throw new AssertionError(e);
                }
            });
        });
    }

    private final class Host {
        @JavascriptInterface
        public void post(String json) {
            runOnUiThread(() -> onMessage(json));
        }
    }

    private final class Page extends WebViewClient {
        @Override
        public void onPageFinished(WebView view, String url) {
            if (ready || closing || web == null) return;
            try {
                String open = "window.XHubSheet?(window.XHubSheet.deliver(" + Bridge.open(purchase) + "),1):0";
                view.evaluateJavascript(open, answer -> {
                    if ("0".equals(answer)) end(Bridge.failed("SHEET_NOT_LOADED"));
                });
                ready = true;
            } catch (JSONException e) {
                throw new AssertionError(e);
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            end(Bridge.failed("WEBVIEW_GONE"));
            return true;
        }
    }
}
