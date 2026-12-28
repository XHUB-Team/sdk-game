package online.xhub.sdk;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import okhttp3.mockwebserver.Dispatcher;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okhttp3.mockwebserver.SocketPolicy;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.annotation.RealObject;
import org.robolectric.shadow.api.Shadow;
import org.robolectric.shadows.ShadowActivity;
import org.robolectric.shadows.ShadowAlertDialog;
import org.robolectric.shadows.ShadowPackageManager;
import org.robolectric.shadows.ShadowWebView;
import org.robolectric.util.ReflectionHelpers;
import org.robolectric.util.ReflectionHelpers.ClassParameter;

import java.io.IOException;
import java.lang.reflect.Proxy;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/** Покупка целиком: настоящий сервер на 127.0.0.1, вместо страницы панели её сообщения моста. */
@RunWith(RobolectricTestRunner.class)
@Config(shadows = {SheetTest.Recorder.class, SheetTest.Screen.class})
public class SheetTest {
    /** Знает, каких приложений на телефоне нет. */
    @Implements(Activity.class)
    public static class Screen extends ShadowActivity {
        @RealObject private Activity activity;

        @Implementation
        protected void startActivity(Intent intent) {
            if (missing.contains(intent.getScheme())) throw new ActivityNotFoundException();
            Shadow.directlyOn(activity, Activity.class, "startActivity", ClassParameter.from(Intent.class, intent));
        }
    }

    /** Помнит всё, что приложение сказало странице. */
    @Implements(WebView.class)
    public static class Recorder extends ShadowWebView {
        static final List<String> scripts = new ArrayList<>();
        static int loads;
        /** Что страница отвечает на сообщения; null: молчит. */
        static String answer;

        @Implementation
        @Override
        protected void evaluateJavascript(String script, ValueCallback<String> callback) {
            scripts.add(script);
            if (callback != null && answer != null) callback.onReceiveValue(answer);
        }

        @Implementation
        @Override
        protected void loadUrl(String url) {
            loads++;
            super.loadUrl(url);
        }
    }

    private static final String CHROME = "com.android.chrome";
    private static final List<String> missing = new ArrayList<>();
    private static final String SBER = "bank100000000111://qr.nspk.ru/AS1?type=02&sum=17000&cur=RUB";
    private static final String PAGE = "https://pay.x-hub.online/p/pay_1";

    private final List<BuyResult> results = new ArrayList<>();
    private final List<String> requests = new ArrayList<>();
    private final List<Runnable> network = new ArrayList<>();
    private final List<JSONObject> steps = new ArrayList<>();
    private final List<String> stepPasses = new ArrayList<>();
    private MockResponse stepsAnswer = new MockResponse().setResponseCode(204);
    private MockWebServer server;
    private String state = "new";
    private String orderId = "ord_1";
    private ActivityController<Activity> gameScreen;
    private Activity game;
    private ActivityController<SheetActivity> sheet;

    @Before
    public void setUp() throws IOException {
        server = new MockWebServer();
        server.setDispatcher(new Dispatcher() {
            @Override
            public MockResponse dispatch(RecordedRequest http) {
                if ("/steps".equals(http.getPath())) return steps(http);
                requests.add(http.getMethod() + " " + http.getPath() + " " + http.getHeader("Authorization"));
                return new MockResponse().setBody("{\"orderId\":\"" + orderId + "\",\"productId\":\"gems\",\"amountRub\":\"170.00\",\"state\":\"" + state + "\"}");
            }
        });
        server.start();
        Recorder.scripts.clear();
        Recorder.answer = null;
        missing.clear();
        SheetActivity.network = Runnable::run;
        StepQueue.network = Runnable::run;
        Purchase.current = null;
        XHubPay.server = new GameServer("http://127.0.0.1:" + server.getPort() + "/", () -> "pass-1");
        gameScreen = Robolectric.buildActivity(Activity.class).setup();
        game = gameScreen.get();
    }

    @After
    public void tearDown() throws IOException {
        XHubPay.onEvent(null);
        server.shutdown();
    }

    // Возврат и статус

    @Test
    public void paidOnlyWhenTheServerSaysSo() throws Exception {
        payByCard();
        state = "paid";
        say(request("get"));
        say(closed("paid"));
        assertResult(BuyResult.Status.PAID, "ord_1", null);
    }

    @Test
    public void returnFromThePageIsNotAPayment() throws Exception {
        payByCard();
        assertTrue(sheet.get().takes(Uri.parse(XHubPay.server.baseUrl + "/pay/return?payment=1")));
        idle();
        assertNull("страница свернулась", page());
        assertTrue(lastScript(), lastScript().contains("\"type\":\"resume\""));
        assertTrue("возврат сам по себе не ответ", results.isEmpty());
        say(request("get"));
        say(closed("paid"));
        assertResult(BuyResult.Status.PENDING, "ord_1", null);
    }

    @Test
    public void paidStatusFoldsThePageWithoutAReturn() throws Exception {
        payByCard();
        say(request("get"));
        assertNotNull("ещё ждём", page());
        state = "paid";
        say(request("get"));
        assertNull(page());
        assertTrue(results.isEmpty());
    }

    @Test
    public void openPageLeavesPollingToTheSheet() throws Exception {
        payByCard();
        int before = scripts().size();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(5));
        assertEquals(before, scripts().size());
    }

    @Test
    public void returnLinkBringsTheSheetBackAndDropsTheTab() {
        Activity back = openReturnLink();
        Intent started = shadowOf(back).getNextStartedActivity();
        assertEquals(new ComponentName(back, SheetActivity.class), started.getComponent());
        assertEquals(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP, started.getFlags());
        assertNull(started.getData());
        assertTrue(back.isFinishing());
    }

    /** Частоту опроса держит сама панель (src/web/flow.ts): приложение только говорит ей, что игрок вернулся. */
    @Test
    public void backFromTheBankToThePaymentHostAsksForTheOrder() throws Exception {
        payByCard();
        WebView page = pages().get(0);
        int before = scripts().size();
        visit(page, "https://pay.x-hub.online/r/1");
        visit(page, "https://provider.example/card");
        visit(page, "https://bank.example/3ds");
        visit(page, "https://provider.example/result");
        assertEquals("чужие страницы частоту не меняют", before, scripts().size());

        visit(page, "https://pay.x-hub.online/p/pay_1");
        assertEquals("вернулись: спросить сейчас", before + 1, scripts().size());
        assertTrue(lastScript(), lastScript().contains("\"type\":\"resume\""));
        visit(page, "https://pay.x-hub.online/p/pay_1#done");
        assertEquals("возврат один", before + 1, scripts().size());
        assertTrue("страница на месте, исход решит заказ", page().isOpen());
        assertTrue(results.isEmpty());
    }

    @Test
    public void paymentHostComesFromTheOrderLink() throws Exception {
        openSheet();
        say(create());
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"https://api2.x-hub.online/r/1\"}");
        WebView page = pages().get(0);
        visit(page, "https://bank.example/3ds");
        int before = scripts().size();
        visit(page, "https://pay.x-hub.online/p/pay_1");
        assertEquals("другой хост, хоть и X-Hub", before, scripts().size());
        visit(page, "https://api2.x-hub.online/p/pay_1");
        assertEquals(before + 1, scripts().size());
    }

    @Test
    public void backWhileTheSheetIsGoneIsNotLost() throws Exception {
        payByCard();
        WebView page = pages().get(0);
        visit(page, "https://bank.example/3ds");
        sheet.pause().stop();
        sheet.get().finish();
        sheet.destroy();
        visit(page, "https://pay.x-hub.online/p/pay_1");
        gameScreen.resume();
        idle();
        reopenSheet();
        assertTrue("заказ открыт как вернувшийся: панель сама спрашивает его раз в секунду", lastScript().contains("\"orderId\":\"ord_1\""));
        assertEquals(page, pages().get(0));
        int before = scripts().size();
        visit(page, "https://pay.x-hub.online/p/pay_1?again");
        assertEquals("тот же возврат второй раз не считается", before, scripts().size());
    }

    @Test
    public void silentWhileThePlayerIsAwayAndAsksOnceOnReturn() throws Exception {
        payByCard();
        sheet.get().onPageLost();
        idle();
        sheet.pause().stop();
        int before = scripts().size();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMinutes(10));
        assertEquals("в фоне таймера нет", before, scripts().size());
        sheet.restart().start().resume();
        idle();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMinutes(1));
        assertEquals("один раз, дальше частоту держит панель", before + 1, scripts().size());
        assertTrue(lastScript(), lastScript().contains("\"type\":\"resume\""));
    }

    @Test
    public void silentUntilThePageWasOpened() throws Exception {
        openSheet();
        say(create());
        int before = scripts().size();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(5));
        assertEquals(before, scripts().size());
    }

    // Игрок закрыл страницу или панель сам

    @Test
    public void pageClosedByHandLeavesThePaymentPossible() throws Exception {
        payByCard();
        sheet.get().onBackPressed();
        idle();
        assertFalse(page().isOpen());
        assertFalse("свернулась страница, а не покупка", sheet.get().isFinishing());
        say(closed("pending"));
        assertResult(BuyResult.Status.PENDING, "ord_1", null);
    }

    @Test
    public void refusedPaymentIsClosed() throws Exception {
        payByCard();
        state = "closed";
        say(request("get"));
        say(closed("closed"));
        assertResult(BuyResult.Status.CLOSED, "ord_1", null);
    }

    @Test
    public void expiredLinkCanStillBePaid() throws Exception {
        payByCard();
        state = "closed";
        say(request("get"));
        say("{\"v\":1,\"type\":\"closed\",\"result\":{\"status\":\"pending\"}}");
        assertResult(BuyResult.Status.PENDING, "ord_1", null);
    }

    @Test
    public void closedBeforeThePageIsClosed() throws Exception {
        openSheet();
        say(create());
        say(closed("closed"));
        assertResult(BuyResult.Status.CLOSED, "ord_1", null);
    }

    @Test
    public void resumedPaymentClosedWithoutThePageIsStillPending() throws Exception {
        openSheet();
        state = "payment_pending";
        say(request("get"));
        say(closed("pending"));
        assertResult(BuyResult.Status.PENDING, "ord_1", null);
    }

    @Test
    public void secondBackClosesASheetThatDoesNotAnswer() {
        openSheet();
        sheet.get().onBackPressed();
        assertTrue(lastScript().contains("\"type\":\"back\""));
        assertFalse(sheet.get().isFinishing());
        sheet.get().onBackPressed();
        assertTrue(sheet.get().isFinishing());
        assertResult(BuyResult.Status.CLOSED, null, null);
    }

    @Test
    public void backStepsInsideTheSheetAndClosesItOnTheChoice() throws Exception {
        openSheet();
        say(create());
        Recorder.answer = "true";
        sheet.get().onBackPressed();
        sheet.get().onBackPressed();
        assertFalse("два шага назад: список, банки", sheet.get().isFinishing());
        assertTrue(results.isEmpty());

        Recorder.answer = "false";
        sheet.get().onBackPressed();
        assertFalse("закрывается сама, со своим движением", sheet.get().isFinishing());
        say(closed("closed"));
        assertTrue(sheet.get().isFinishing());
        assertResult(BuyResult.Status.CLOSED, "ord_1", null);
    }

    // Игрок вернулся в игру через иконку: singleTask активность движка закрыла панель, процесс жив

    @Test
    public void bankPageSurvivesTheReturnThroughTheIcon() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        returnThroughTheIcon();

        Intent again = shadowOf(game).getNextStartedActivity();
        assertNotNull("панель поднимается сама", again);
        assertEquals(new ComponentName(game, SheetActivity.class), again.getComponent());
        assertNull("и только одна", shadowOf(game).getNextStartedActivity());
        int loads = Recorder.loads;
        reopenSheet();
        assertEquals("загрузилась только страница самой панели", loads + 1, Recorder.loads);
        assertEquals("та же страница банка", bank, pages().get(0));
        assertFalse(shadowOf(bank).wasDestroyCalled());
        assertTrue(page().isShown());
        assertTrue("ответа ещё не было", results.isEmpty());

        state = "paid";
        say(request("get"));
        say(closed("paid"));
        assertResult(BuyResult.Status.PAID, "ord_1", null);
        assertTrue(shadowOf(bank).wasDestroyCalled());
    }

    @Test
    public void iconReturnWorksWhicheverActivityMovesFirst() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        sheet.pause().stop();
        sheet.get().finish();
        gameScreen.resume();
        idle();
        assertNull("прежняя панель ещё не закрыта", shadowOf(game).getNextStartedActivity());
        sheet.destroy();
        idle();
        assertNotNull(shadowOf(game).getNextStartedActivity());
        reopenSheet();
        assertEquals(bank, pages().get(0));
    }

    @Test
    public void foldedPageAlsoSurvivesTheIcon() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        sheet.get().onBackPressed();
        idle();
        returnThroughTheIcon();
        reopenSheet();
        assertFalse("игрок её свернул", page().isShown());
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"" + PAGE + "\"}");
        assertEquals(bank, pages().get(0));
        assertTrue(page().isShown());
    }

    @Test
    public void secondBuyWhileTheSheetComesBackIsBusy() throws Exception {
        payByCard();
        returnThroughTheIcon();
        shadowOf(game).clearNextStartedActivities();
        buy();
        assertResult(BuyResult.Status.FAILED, null, "BUSY");
        assertNull(shadowOf(game).getNextStartedActivity());
    }

    @Test
    public void returnFromTheBankWithoutTheSheetReleasesThePage() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        sheet.pause().stop();
        sheet.get().finish();
        sheet.destroy();
        bank.getWebViewClient().onPageStarted(bank, XHubPay.server.baseUrl + "/return", null);
        idle();
        assertTrue(shadowOf(bank).wasDestroyCalled());

        gameScreen.resume();
        idle();
        reopenSheet();
        assertNull(page());
        assertTrue(lastScript(), lastScript().contains("\"orderId\":\"ord_1\""));
        assertTrue(results.isEmpty());
    }

    @Test
    public void outcomeWithoutTheSheetReleasesThePage() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        SheetActivity.network = network::add;
        state = "paid";
        say(request("get"));
        sheet.pause().stop();
        sheet.get().finish();
        sheet.destroy();
        assertFalse(shadowOf(bank).wasDestroyCalled());
        network.remove(0).run();
        idle();
        assertTrue(shadowOf(bank).wasDestroyCalled());
    }

    @Test
    public void closedGameGetsItsOnlyAnswerAndReleasesThePage() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        sheet.pause().stop();
        sheet.get().finish();
        sheet.destroy();
        gameScreen.stop();
        game.finish();
        gameScreen.destroy();
        idle();
        assertResult(BuyResult.Status.PENDING, "ord_1", null);
        assertTrue(shadowOf(bank).wasDestroyCalled());
        assertNull(Purchase.current);
    }

    @Test
    public void questionsOfTheBankPageReachThePlayer() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        returnThroughTheIcon();
        reopenSheet();
        List<Boolean> answers = new ArrayList<>();
        assertTrue(bank.getWebChromeClient().onJsConfirm(bank, "https://bank.example/a", "Отменить платёж?", question(answers)));
        AlertDialog dialog = ShadowAlertDialog.getLatestAlertDialog();
        assertTrue(dialog.isShowing());
        assertEquals("Отменить платёж?", shadowOf(dialog).getMessage().toString());
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
        idle();
        assertFalse(dialog.isShowing());
        assertEquals("[true]", answers.toString());

        JsResult second = question(answers);
        bank.getWebChromeClient().onJsConfirm(bank, "https://bank.example/a", "Отправить код ещё раз?", second);
        assertTrue(ShadowAlertDialog.getLatestAlertDialog().isShowing());
        sheet.pause().stop();
        sheet.get().finish();
        sheet.destroy();
        idle();
        assertFalse("вопрос не остаётся над закрытой панелью", ShadowAlertDialog.getLatestAlertDialog().isShowing());
        assertTrue("банк получил ответ, а не завис", shadowOf(second).wasCancelled());
    }

    @Test
    public void waitingPageDoesNotHoldTheClosedSheet() throws Exception {
        payByCard();
        WebView bank = pages().get(0);
        Activity closed = sheet.get();
        sheet.pause().stop();
        sheet.get().finish();
        sheet.destroy();
        assertNull("страница снята с экрана", bank.getRootView().getParent());
        for (Context c = bank.getContext(); c instanceof ContextWrapper; c = ((ContextWrapper) c).getBaseContext()) {
            assertFalse("страница держит закрытую панель", c == closed);
        }
    }

    @Test
    public void lateMessagesToAClosedSheetDoNothing() throws Exception {
        payByCard();
        sheet.get().onBackPressed();
        idle();
        SheetActivity.network = network::add;
        say(request("get"));
        SheetActivity closed = sheet.get();
        say(closed("pending"));
        sheet.pause().stop().destroy();
        assertResult(BuyResult.Status.PENDING, "ord_1", null);

        state = "paid";
        network.remove(0).run();
        closed.onMessage("{\"v\":1,\"type\":\"open_url\",\"url\":\"" + PAGE + "2\"}");
        closed.onMessage(closed("paid"));
        closed.onPageLost();
        closed.takes(Uri.parse(XHubPay.server.baseUrl + "/return"));
        idle();
        assertEquals("ответ один", 1, results.size());
        assertNull(shadowOf(closed).getNextStartedActivity());
        assertNull(Purchase.current);
    }

    // Процесс умер, пока игрок был в банке

    @Test
    public void restoredAfterProcessDeathContinuesTheSameOrder() throws Exception {
        payByCard();
        Bundle saved = new Bundle();
        sheet.pause().stop().saveInstanceState(saved);
        Purchase.current = null;
        XHubPay.server = null;
        requests.clear();

        sheet = Robolectric.buildActivity(SheetActivity.class).create(saved).start().restoreInstanceState(saved).resume().visible();
        loadPage();
        assertTrue(lastScript(), lastScript().contains("\"orderId\":\"ord_1\""));
        state = "paid";
        say(request("get"));
        assertEquals("[GET /orders/ord_1 Bearer pass-1]", requests.toString());
        assertTrue(lastScript(), lastScript().contains(new JSONObject().put("paymentUrl", PAGE).toString().replaceAll("[{}]", "")));
        say(closed("paid"));
        assertTrue(sheet.get().isFinishing());
        assertTrue("прежнего вызова игры уже нет", results.isEmpty());
    }

    @Test
    public void withoutAPurchaseTheSheetDoesNotStay() {
        assertTrue(Robolectric.buildActivity(SheetActivity.class).create().get().isFinishing());
    }

    // Картинка товара

    @Test
    public void displayIconReachesThePage() {
        XHubPay.buy(game, "gems", new Display("a", "b", "https://cdn.example/gem.png"), results::add);
        idle();
        gameScreen.pause();
        sheet = Robolectric.buildActivity(SheetActivity.class).setup();
        loadPage();
        assertTrue(lastScript(), lastScript().contains("\"icon\"") && lastScript().contains("gem.png"));
    }

    /** Снимок активности мал: большая data-картинка в него не кладётся, адрес и малая картинка переживают процесс. */
    @Test
    public void bigDataIconIsNotSavedToTheBundle() {
        String big = "data:image/png;base64," + new String(new char[100_000]).replace('\0', 'A');
        assertNull(savedIcon(big).getString("icon"));
        String url = "https://cdn.example/gem.png";
        Bundle saved = savedIcon(url);
        assertEquals(url, saved.getString("icon"));
        assertEquals(url, Purchase.restore(saved, RuntimeEnvironment.getApplication()).display.icon);
    }

    // Вторая покупка

    @Test
    public void secondBuyWhileTheSheetIsOpenIsBusy() {
        buy();
        buy();
        assertResult(BuyResult.Status.FAILED, null, "BUSY");
        assertNotNull(shadowOf(game).getNextStartedActivity());
        assertNull("второй панели нет", shadowOf(game).getNextStartedActivity());
    }

    @Test
    public void nextBuyWorksAfterTheAnswer() throws Exception {
        openSheet();
        say(closed("closed"));
        shadowOf(game).clearNextStartedActivities();
        buy();
        assertNotNull(shadowOf(game).getNextStartedActivity());
        assertEquals(1, results.size());
    }

    @Test
    public void buyBeforeConfigureFails() {
        XHubPay.server = null;
        buy();
        assertResult(BuyResult.Status.FAILED, null, "NOT_CONFIGURED");
    }

    @Test(expected = IllegalArgumentException.class)
    public void openHttpServerIsRefused() {
        XHubPay.configure("http://game.example.com/api", () -> "pass");
    }

    // Мост

    @Test
    public void foreignMessagesDoNothing() throws Exception {
        openSheet();
        requests.clear();
        int before = scripts().size();
        for (String foreign : new String[] {
                "", "null", "[]", "not json", "{}",
                "{\"v\":2,\"type\":\"open_url\",\"url\":\"" + PAGE + "\"}",
                "{\"v\":2,\"type\":\"request\",\"id\":1,\"action\":\"get\",\"body\":{\"orderId\":\"ord_1\"}}",
                "{\"v\":1,\"type\":\"open_url\"}",
                "{\"v\":1,\"type\":\"open_url\",\"url\":{\"a\":1}}",
                "{\"v\":1,\"type\":\"request\",\"id\":\"1\",\"action\":\"get\",\"body\":{\"orderId\":\"ord_1\"}}",
                "{\"v\":1,\"type\":\"request\",\"id\":1,\"action\":\"refund\",\"body\":{\"orderId\":\"ord_1\"}}",
                "{\"v\":1,\"type\":\"request\",\"id\":1,\"action\":\"pay\",\"body\":{\"orderId\":\"ord_1\",\"method\":\"cash\"}}",
                "{\"v\":1,\"type\":\"request\",\"id\":1,\"action\":\"get\",\"body\":{}}",
                "{\"v\":1,\"type\":\"request\",\"id\":1,\"action\":\"get\"}",
                "{\"v\":1,\"type\":\"closed\"}",
                "{\"v\":1,\"type\":\"grant\",\"gems\":1000}"}) {
            say(foreign);
        }
        assertTrue(requests.toString(), requests.isEmpty());
        assertEquals(before, scripts().size());
        assertNull(page());
        assertTrue(results.isEmpty());
        assertFalse(sheet.get().isFinishing());
    }

    @Test
    public void orderIdCannotLeaveTheOrdersPath() throws Exception {
        openSheet();
        requests.clear();
        say("{\"v\":1,\"type\":\"request\",\"id\":1,\"action\":\"get\",\"body\":{\"orderId\":\"../admin?x=1\"}}");
        assertEquals("[GET /orders/..%2Fadmin%3Fx%3D1 Bearer pass-1]", requests.toString());
    }

    @Test
    public void foreignLinkIsNotOpened() throws Exception {
        openSheet();
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"https://evil.example/p/1\"}");
        assertNull(page());
        assertResult(BuyResult.Status.FAILED, null, "BAD_PAYMENT_URL");
    }

    // Страница оплаты

    @Test
    public void cardPageOpensInsideTheSheetWithoutTheBridge() throws Exception {
        payByCard();
        assertNull("ни вкладки, ни другого экрана", shadowOf(sheet.get()).getNextStartedActivity());
        assertEquals(1, pages().size());
        WebView page = pages().get(0);
        assertEquals(PAGE, shadowOf(page).getLastLoadedUrl());
        assertNull("моста с игрой у чужой страницы нет", shadowOf(page).getJavascriptInterface("XHubHost"));
        assertNotNull(shadowOf(web()).getJavascriptInterface("XHubHost"));
        assertFalse(page.getSettings().getAllowFileAccess());
        assertFalse(page.getSettings().getAllowContentAccess());
    }

    @Test
    public void bankWindowOpensInTheSamePanelAndBackClosesItFirst() throws Exception {
        payByCard();
        WebView page = pages().get(0);
        WebView.WebViewTransport transport = page.new WebViewTransport();
        Message m = Message.obtain(new android.os.Handler(Looper.getMainLooper()), 0, transport);
        assertTrue(page.getWebChromeClient().onCreateWindow(page, false, true, m));
        assertEquals(2, pages().size());
        assertEquals(transport.getWebView(), pages().get(1));
        sheet.get().onBackPressed();
        assertEquals(1, pages().size());
        sheet.get().onBackPressed();
        idle();
        assertFalse(page().isOpen());
    }

    @Test
    public void foldedPageOpensAgainAsThePlayerLeftIt() throws Exception {
        payByCard();
        WebView page = pages().get(0);
        sheet.get().onBackPressed();
        idle();
        assertEquals(View.GONE, page().getVisibility());
        assertTrue("после сворачивания спрашиваем заказ", lastScript().contains("\"type\":\"resume\""));
        int loads = Recorder.loads;
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"" + PAGE + "\"}");
        assertTrue(page().isOpen());
        assertEquals("тот же WebView с введёнными полями", page, pages().get(0));
        assertEquals("ничего не загружалось", loads, Recorder.loads);
    }

    @Test
    public void newOrderLoadsItsOwnPage() throws Exception {
        payByCard();
        sheet.get().onBackPressed();
        idle();
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"" + PAGE + "2\"}");
        assertEquals(1, pages().size());
        assertEquals(PAGE + "2", shadowOf(pages().get(0)).getLastLoadedUrl());
    }

    @Test
    public void silentPageTurnsIntoAMessageWithRetry() throws Exception {
        payByCard();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(PagePanel.PATIENCE_MS + 100));
        ArrayList<View> found = new ArrayList<>();
        page().findViewsWithText(found, sheet.get().getString(R.string.xhub_page_retry), View.FIND_VIEWS_WITH_TEXT);
        View retry = found.get(found.size() - 1);
        assertTrue(retry.isShown());
        int loads = Recorder.loads;
        retry.performClick();
        assertFalse(retry.isShown());
        assertEquals("страница запрошена заново", loads + 1, Recorder.loads);
        assertEquals(PAGE, shadowOf(pages().get(0)).getLastLoadedUrl());
    }

    @Test
    public void returnFromTheBankFoldsThePageAtOnceAndLetsItLoadUnseen() throws Exception {
        payByCard();
        WebView page = pages().get(0);
        page.getWebViewClient().onPageStarted(page, PAGE, null);
        assertTrue("первый заход на X-Hub страницу не прячет", page().isOpen());
        visit(page, "https://bank.example/confirm");
        page.getWebViewClient().onPageStarted(page, PAGE + "?back", null);
        assertFalse("панель сложилась до того, как страница показалась", page().isOpen());
        assertEquals(View.INVISIBLE, page.getVisibility());
        assertNotNull("страница догружается: по ней X-Hub узнаёт о возврате", page());
        assertTrue(lastScript(), lastScript().contains("\"type\":\"resume\""));
        assertTrue(results.isEmpty());

        open(PAGE);
        assertTrue("открыть ещё раз показывает ту же страницу", page().isOpen());
        assertEquals(View.VISIBLE, page.getVisibility());
    }

    @Test
    public void addressBarShowsThePageAndNotTheOrderLink() throws Exception {
        payByCard();
        WebView page = pages().get(0);
        page.getWebViewClient().doUpdateVisitedHistory(page, "https://bank.example/confirm", false);
        ArrayList<View> found = new ArrayList<>();
        page().findViewsWithText(found, "bank.example", View.FIND_VIEWS_WITH_TEXT);
        assertEquals(1, found.size());
    }

    @Test
    public void bankLinksLeaveForTheApplicationAndNeverForABrowser() throws Exception {
        payByCard();
        SheetActivity a = sheet.get();
        assertFalse(a.takes(Uri.parse("https://bank.example/confirm")));
        assertNull(shadowOf(a).getNextStartedActivity());

        assertTrue(a.takes(Uri.parse("bank100000000111://pay/1")));
        assertEquals("bank100000000111", shadowOf(a).getNextStartedActivity().getScheme());

        assertTrue(a.takes(Uri.parse("intent://pay#Intent;scheme=https;component=" + a.getPackageName() + "/.Secret;launchFlags=0x3;end")));
        Intent web = shadowOf(a).getNextStartedActivity();
        assertNull("страница не выбирает экран", web.getComponent());
        assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER, web.getFlags());

        for (String closed : new String[] {"file:///data/data/x", "content://x/y", "javascript:alert(1)", "intent:#Intent;scheme=file;end"}) {
            assertTrue(closed, a.takes(Uri.parse(closed)));
            assertNull(closed, shadowOf(a).getNextStartedActivity());
        }
        assertNotNull("страница осталась", page());
    }

    @Test
    public void returnLinkOfAnyKindFoldsThePage() throws Exception {
        for (String back : new String[] {"xhub-game://return", "intent://return#Intent;scheme=xhub-game;package=any.game;end"}) {
            Purchase.current = null;
            payByCard();
            assertTrue(back, sheet.get().takes(Uri.parse(back)));
            idle();
            assertNull(back, page());
        }
        Purchase.current = null;
        payByCard();
        assertFalse("чужой адрес с тем же хвостом", sheet.get().takes(Uri.parse("https://evil.example/return")));
    }

    @Test
    public void sbpLinkGoesToTheBankApplicationAndNeverToABrowser() throws Exception {
        openSheet();
        say(create());
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"https://qr.nspk.ru/AS1\"}");
        Intent bank = shadowOf(sheet.get()).getNextStartedActivity();
        assertEquals(Uri.parse("https://qr.nspk.ru/AS1"), bank.getData());
        assertTrue((bank.getFlags() & Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER) != 0);
        assertNull(page());
    }

    // Банк выбран в панели

    @Test
    public void bankChosenInTheSheetOpensItsApplication() throws Exception {
        installBrowser(CHROME);
        openSheet();
        say(create());
        open(SBER);
        Intent bank = shadowOf(sheet.get()).getNextStartedActivity();
        assertEquals(Uri.parse(SBER), bank.getData());
        assertNull(bank.getComponent());
        assertNull(bank.getPackage());
        assertNull("ни вкладки браузера", shadowOf(sheet.get()).getNextStartedActivity());
        assertNull("ни страницы X-Hub", page());
        assertTrue(results.isEmpty());

        int before = scripts().size();
        sheet.pause().stop();
        sheet.restart().start().resume();
        idle();
        assertEquals("вернулся из банка: спросить заказ сейчас", before + 1, scripts().size());
        assertTrue(lastScript(), lastScript().contains("\"type\":\"resume\""));
    }

    @Test
    public void missingBankApplicationIsReportedToTheSheet() throws Exception {
        missing.add("bank100000000111");
        payByCard();
        open(SBER);
        assertNull(shadowOf(sheet.get()).getNextStartedActivity());
        assertTrue(lastScript(), lastScript().contains("\"type\":\"open_failed\""));
        assertTrue("покупка идёт дальше", results.isEmpty());
        assertFalse(sheet.get().isFinishing());

        open("bank100000000004://qr.nspk.ru/AS1");
        assertEquals("другой банк открывается сразу", "bank100000000004", shadowOf(sheet.get()).getNextStartedActivity().getScheme());
    }

    @Test
    public void bankLinkOfAnotherHostIsNotOpened() throws Exception {
        openSheet();
        open("bank100000000111://evil.example/AS1");
        assertNull(shadowOf(sheet.get()).getNextStartedActivity());
        assertResult(BuyResult.Status.FAILED, null, "BAD_PAYMENT_URL");
    }

    @Test
    public void aPurchaseRestoredAfterTheBankAsksForTheOrder() throws Exception {
        openSheet();
        say(create());
        state = "payment_pending";
        say(request("get"));
        open(SBER);
        Bundle saved = new Bundle();
        sheet.pause().stop().saveInstanceState(saved);
        Purchase.current = null;
        requests.clear();

        sheet = Robolectric.buildActivity(SheetActivity.class).create(saved).start().restoreInstanceState(saved).resume().visible();
        loadPage();
        assertTrue(lastScript(), lastScript().contains("\"orderId\":\"ord_1\""));
        say(request("get"));
        assertEquals("[GET /orders/ord_1 Bearer pass-1]", requests.toString());
        assertFalse("ссылка банка это не страница оплаты", lastScript().contains("paymentUrl"));
        int before = scripts().size();
        sheet.pause().resume();
        idle();
        assertEquals("заказ спрашивается при каждом возврате", before + 1, scripts().size());
        state = "paid";
        say(request("get"));
        assertTrue(lastScript(), lastScript().contains("\"state\":\"paid\""));
    }

    @Test
    public void lateAnswerAboutTheFormerOrderDoesNotReplaceTheNewOne() throws Exception {
        payByCard();
        SheetActivity.network = network::add;
        say(request("get"));
        SheetActivity.network = Runnable::run;
        orderId = "ord_2";
        say(create());
        say("{\"v\":1,\"type\":\"request\",\"id\":2,\"action\":\"pay\",\"body\":{\"orderId\":\"ord_2\",\"method\":\"card\"}}");
        open(PAGE + "2");
        orderId = "ord_1";
        network.remove(0).run();
        idle();
        int before = scripts().size();
        sheet.pause().resume();
        idle();
        assertEquals("новый заказ всё ещё ждут", before + 1, scripts().size());
        say(closed("pending"));
        assertResult(BuyResult.Status.PENDING, "ord_2", null);
    }

    @Test
    public void theKeyboardDoesNotCoverTheListOfBanks() throws Exception {
        openSheet();
        View root = (View) web().getParent();
        WindowInsets typing = new WindowInsets.Builder()
                .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 40))
                .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, 600))
                .build();
        root.dispatchApplyWindowInsets(typing);
        assertEquals("панель стоит над клавиатурой", 600, root.getPaddingBottom());
        say(create());
        open(PAGE);
        root.dispatchApplyWindowInsets(typing);
        assertEquals("страница оплаты двигается сама", 40, root.getPaddingBottom());
    }

    // Страница оплаты живёт в панели: браузер игрока не открывается, даже когда он есть

    @Test
    public void paymentPageStaysInTheSheetWhenThePlayerHasChrome() throws Exception {
        installBrowser(CHROME);
        payByCard();
        assertNotNull("страница в нашей панели", page());
        assertNull("вкладки браузера нет", shadowOf(sheet.get()).getNextStartedActivity());
        assertTrue(results.isEmpty());
    }

    @Test
    public void secondTapWhileTheBankOpensStartsItOnce() throws Exception {
        openSheet();
        say(create());
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"https://qr.nspk.ru/AS1\"}");
        assertNotNull(shadowOf(sheet.get()).getNextStartedActivity());
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"https://qr.nspk.ru/AS1\"}");
        assertNull("приложение банка ещё открывается", shadowOf(sheet.get()).getNextStartedActivity());
    }

    // Шаги окна

    private static final String STEP_PATH = "/p/11111111-2222-3333-4444-555555555555/step?s=sdk&e=link_opened";

    @Test
    public void eventsReachTheListenerAndDoNotCloseTheSheet() {
        List<SheetEvent> events = new ArrayList<>();
        XHubPay.onEvent(events::add);
        openSheet();
        // Шаг в воронку только ставится в очередь: настоящий адрес X-Hub из теста не зовётся.
        SheetActivity.network = network::add;
        say(event("https://pay.x-hub.online" + STEP_PATH));
        say(event("https://evil.example" + STEP_PATH));

        assertEquals(2, events.size());
        SheetEvent first = events.get(0);
        assertEquals("link_opened", first.type);
        assertEquals("gems", first.productId);
        assertEquals("ord_1", first.orderId);
        assertEquals(1797980000000L, first.at);
        assertEquals("card", first.method);
        assertNull(first.screen);
        assertEquals("в воронку только адрес X-Hub", 1, network.size());
        assertFalse(sheet.get().isFinishing());
        assertTrue(results.isEmpty());
    }

    @Test
    public void listenerThatThrowsDoesNotBreakThePurchase() throws Exception {
        XHubPay.onEvent(e -> {
            throw new IllegalStateException("ошибка игры");
        });
        payByCard();
        say(event(""));
        state = "paid";
        say(request("get"));
        say(closed("paid"));
        assertResult(BuyResult.Status.PAID, "ord_1", null);
    }

    @Test
    public void stepBeaconGoesOnlyToThePaymentHost() {
        assertTrue(StepBeacon.allowed("https://pay.x-hub.online" + STEP_PATH));
        assertFalse(StepBeacon.allowed("http://pay.x-hub.online" + STEP_PATH));
        assertFalse(StepBeacon.allowed("https://evil.example" + STEP_PATH));
        assertFalse(StepBeacon.allowed("https://pay.x-hub.online/p/11111111-2222-3333-4444-555555555555/go"));
        assertFalse(StepBeacon.allowed(""));
        assertFalse(StepBeacon.allowed(null));
    }

    @Test
    public void stepSendIsAPostWithoutThePassAndSwallowsAnUnreachableHost() {
        requests.clear();
        StepBeacon.send(server.url(STEP_PATH).toString());
        assertEquals("[POST " + STEP_PATH + " null]", requests.toString());
        StepBeacon.send("https://127.0.0.1:1/p/x/step");
    }

    // Шаги на сервер игры

    private static final String ATTEMPT = "3f2b8c1e-5d47-4a90-8e6b-0c9d7a1f2e34";

    @Test
    public void stepsGoToTheGameServerWithThePassOfThePlayer() throws Exception {
        List<SheetEvent> events = new ArrayList<>();
        XHubPay.onEvent(events::add);
        openSheet();
        long before = System.currentTimeMillis();
        say(step("sheet_opened", ""));
        say(step("link_opened", ",\"orderId\":\"ord_1\",\"method\":\"card\""));
        say(step("paid", ",\"orderId\":\"ord_1\""));
        say(step("closed", ",\"orderId\":\"ord_1\",\"screen\":\"success\""));

        assertEquals("[POST Bearer pass-1, POST Bearer pass-1, POST Bearer pass-1]", stepPasses.toString());
        assertEquals("оплату знает сам сервер", "[[sheet_opened], [link_opened], [closed]]", sent().toString());
        JSONObject opened = steps.get(1).getJSONArray("steps").getJSONObject(0);
        assertEquals("gems", opened.getString("productId"));
        assertEquals(ATTEMPT, opened.getString("attemptId"));
        assertEquals("ord_1", opened.getString("orderId"));
        assertEquals("card", opened.getString("method"));
        assertEquals(1797980000000L, opened.getLong("at"));
        assertEquals("success", steps.get(2).getJSONArray("steps").getJSONObject(0).getString("screen"));
        long sentAt = steps.get(0).getLong("sentAt");
        assertTrue(before <= sentAt && sentAt <= System.currentTimeMillis());
        assertEquals("игра слышит и оплату", 4, events.size());
        assertEquals(ATTEMPT, events.get(0).attemptId);
    }

    @Test
    public void aLostStepTravelsWithTheNextOneInOrder() throws Exception {
        openSheet();
        for (MockResponse lost : new MockResponse[] {
                new MockResponse().setResponseCode(500), new MockResponse().setResponseCode(429),
                new MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)}) {
            steps.clear();
            stepsAnswer = lost;
            say(step("sheet_opened", ""));
            stepsAnswer = new MockResponse().setResponseCode(204);
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMinutes(5));
            assertEquals("без нового шага повтора нет", "[sheet_opened]", sent().get(sent().size() - 1).toString());
            int before = sent().size();
            say(step("order_shown", ""));
            assertEquals("[[sheet_opened, order_shown]]", sent().subList(before, sent().size()).toString());
            say(step("closed", ""));
            assertEquals("[closed]", sent().get(before + 1).toString());
        }
    }

    @Test
    public void anOldServerWithoutStepsDropsThemAndSellsAsBefore() throws Exception {
        for (int status : new int[] {404, 400, 500}) {
            Purchase.current = null;
            results.clear();
            state = "new";
            stepsAnswer = new MockResponse().setResponseCode(status);
            payByCard();
            steps.clear();
            say(step("sheet_opened", ""));
            say(step("order_shown", ""));
            assertEquals(status == 500 ? "[[sheet_opened], [sheet_opened, order_shown]]" : "[[sheet_opened], [order_shown]]", sent().toString());
            state = "paid";
            say(request("get"));
            say(closed("paid"));
            assertResult(BuyResult.Status.PAID, "ord_1", null);
        }
    }

    @Test
    public void aHangingStepDoesNotHoldThePayment() throws Exception {
        ExecutorService own = Executors.newSingleThreadExecutor();
        StepQueue.network = own;
        stepsHang = new CountDownLatch(1);
        openSheet();
        say(create());
        say(step("order_shown", ""));
        assertTrue("шаг ушёл", stepsArrived.tryAcquire(5, TimeUnit.SECONDS));
        say(step("pay_started", ""));
        requests.clear();
        say("{\"v\":1,\"type\":\"request\",\"id\":2,\"action\":\"pay\",\"body\":{\"orderId\":\"ord_1\",\"method\":\"card\"}}");
        assertEquals("[POST /orders/ord_1/pay Bearer pass-1]", requests.toString());
        assertTrue(lastScript(), lastScript().contains("\"type\":\"reply\""));
        assertEquals("второй запрос шагов ждёт первый", 1, sent().size());

        stepsHang.countDown();
        own.shutdown();
        assertTrue(own.awaitTermination(5, TimeUnit.SECONDS));
        assertEquals("[[order_shown], [pay_started]]", sent().toString());
    }

    @Test
    public void theQueueOfStepsIsNotTheOneOfOrders() throws Exception {
        SheetActivity.network = network::add;
        openSheet();
        say(step("sheet_opened", ""));
        assertEquals("[[sheet_opened]]", sent().toString());
        assertTrue(network.isEmpty());
    }

    @Test
    public void stepsMadeInOneGoShareTheRequestAndNoneIsAskedTwice() throws Exception {
        StepQueue.network = network::add;
        openSheet();
        for (int i = 0; i < 60; i++) say(step("method_chosen", ",\"method\":\"sbp\""));
        for (Runnable task : network) task.run();
        assertEquals(2, sent().size());
        assertEquals(50, sent().get(0).size());
        assertEquals(10, sent().get(1).size());
    }

    @Test
    public void theAttemptOutlivesTheProcess() throws Exception {
        payByCard();
        say(step("sheet_opened", ""));
        Bundle saved = new Bundle();
        sheet.pause().stop().saveInstanceState(saved);
        Purchase.current = null;
        XHubPay.server = null;
        steps.clear();
        stepPasses.clear();

        sheet = Robolectric.buildActivity(SheetActivity.class).create(saved).start().restoreInstanceState(saved).resume().visible();
        loadPage();
        assertTrue(lastScript(), lastScript().contains("\"attemptId\":\"" + ATTEMPT + "\""));
        say(step("returned", ",\"orderId\":\"ord_1\""));
        assertEquals("[[returned]]", sent().toString());
        assertEquals("[POST Bearer pass-1]", stepPasses.toString());
    }

    @Test
    public void theSheetBroughtBackByTheIconKeepsTheAttempt() throws Exception {
        payByCard();
        say(step("sheet_opened", ""));
        returnThroughTheIcon();
        reopenSheet();
        assertTrue(lastScript(), lastScript().contains("\"attemptId\":\"" + ATTEMPT + "\""));
    }

    @Test
    public void aPurchaseSavedWithoutAnAttemptTakesTheOneOfTheSheet() throws Exception {
        payByCard();
        Bundle saved = new Bundle();
        sheet.pause().stop().saveInstanceState(saved);
        saved.remove("attemptId");
        Purchase.current = null;

        sheet = Robolectric.buildActivity(SheetActivity.class).create(saved).start().restoreInstanceState(saved).resume().visible();
        loadPage();
        assertTrue(lastScript(), lastScript().contains("\"orderId\":\"ord_1\""));
        assertFalse(lastScript(), lastScript().contains("attemptId"));
        say(step("returned", ",\"orderId\":\"ord_1\""));
        assertEquals(ATTEMPT, Purchase.current.attemptId);
        state = "paid";
        say(request("get"));
        assertTrue(lastScript(), lastScript().contains("\"state\":\"paid\""));
    }

    // Помощники

    private final Semaphore stepsArrived = new Semaphore(0);
    private CountDownLatch stepsHang = new CountDownLatch(0);

    private MockResponse steps(RecordedRequest http) {
        try {
            steps.add(new JSONObject(http.getBody().readUtf8()));
            stepPasses.add(http.getMethod() + " " + http.getHeader("Authorization"));
            stepsArrived.release();
            stepsHang.await();
            return stepsAnswer;
        } catch (JSONException | InterruptedException e) {
            throw new AssertionError(e);
        }
    }

    private List<List<String>> sent() throws JSONException {
        List<List<String>> all = new ArrayList<>();
        for (JSONObject body : steps) {
            List<String> types = new ArrayList<>();
            for (int i = 0; i < body.getJSONArray("steps").length(); i++) types.add(body.getJSONArray("steps").getJSONObject(i).getString("type"));
            all.add(types);
        }
        return all;
    }

    private static String step(String type, String more) {
        return "{\"v\":1,\"type\":\"event\",\"event\":{\"type\":\"" + type + "\",\"productId\":\"gems\",\"attemptId\":\"" + ATTEMPT + "\",\"at\":1797980000000" + more + "}}";
    }

    private static void installBrowser(String pkg) {
        ShadowPackageManager pm = shadowOf(RuntimeEnvironment.getApplication().getPackageManager());
        ComponentName tabs = new ComponentName(pkg, pkg + ".Tabs");
        ServiceInfo info = new ServiceInfo();
        info.packageName = pkg;
        info.name = tabs.getClassName();
        pm.addOrUpdateService(info);
        pm.addIntentFilterForService(tabs, new IntentFilter("android.support.customtabs.action.CustomTabsService"));
    }

    private void buy() {
        XHubPay.buy(game, "gems", new Display("100 самоцветов", "Мешочек"), results::add);
        idle();
    }

    private Bundle savedIcon(String icon) {
        Purchase.current = null;
        XHubPay.buy(game, "gems", new Display("a", "b", icon), results::add);
        idle();
        Bundle saved = new Bundle();
        Purchase.current.save(saved);
        return saved;
    }

    private void openSheet() {
        buy();
        gameScreen.pause();
        sheet = Robolectric.buildActivity(SheetActivity.class).setup();
        loadPage();
        shadowOf(game).clearNextStartedActivities();
    }

    private void loadPage() {
        assertEquals(SheetActivity.PAGE, shadowOf(web()).getLastLoadedUrl());
        web().getWebViewClient().onPageFinished(web(), SheetActivity.PAGE);
        assertTrue(lastScript(), lastScript().contains("\"type\":\"open\""));
    }

    private void payByCard() throws Exception {
        openSheet();
        say(create());
        state = "payment_pending";
        say("{\"v\":1,\"type\":\"request\",\"id\":2,\"action\":\"pay\",\"body\":{\"orderId\":\"ord_1\",\"method\":\"card\"}}");
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"" + PAGE + "\"}");
    }

    private Activity openReturnLink() {
        Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse("xhub-game://return"));
        ActivityController<ReturnActivity> c = Robolectric.buildActivity(ReturnActivity.class, link);
        shadowOf(c.get()).setIsTaskRoot(false);
        return c.create().get();
    }

    /** Иконка на рабочем столе: система закрывает всё над активностью игры и показывает её. */
    private void returnThroughTheIcon() {
        shadowOf(game).clearNextStartedActivities();
        sheet.pause().stop();
        sheet.get().finish();
        sheet.destroy();
        gameScreen.resume();
        idle();
    }

    private void reopenSheet() {
        gameScreen.pause();
        sheet = Robolectric.buildActivity(SheetActivity.class).setup();
        loadPage();
    }

    /** Вопрос страницы: конструктор и ответ JsResult для приложений скрыты. */
    private static JsResult question(List<Boolean> answers) throws ClassNotFoundException {
        Class<?> receiver = Class.forName("android.webkit.JsResult$ResultReceiver");
        Object heard = Proxy.newProxyInstance(receiver.getClassLoader(), new Class<?>[] {receiver}, (self, method, args) -> {
            answers.add(ReflectionHelpers.callInstanceMethod(args[0], "getResult"));
            return null;
        });
        return ReflectionHelpers.callConstructor(JsResult.class, ClassParameter.fromComponentLists(new Class<?>[] {receiver}, new Object[] {heard}));
    }

    private static void visit(WebView page, String url) {
        page.getWebViewClient().doUpdateVisitedHistory(page, url, false);
        idle();
    }

    private void open(String url) {
        say("{\"v\":1,\"type\":\"open_url\",\"url\":\"" + url + "\"}");
    }

    private void say(String json) {
        sheet.get().onMessage(json);
        idle();
    }

    private static String create() {
        return "{\"v\":1,\"type\":\"request\",\"id\":1,\"action\":\"create\",\"body\":{\"productId\":\"gems\"}}";
    }

    private static String request(String action) {
        return "{\"v\":1,\"type\":\"request\",\"id\":3,\"action\":\"" + action + "\",\"body\":{\"orderId\":\"ord_1\"}}";
    }

    private static String event(String step) {
        return "{\"v\":1,\"type\":\"event\",\"event\":{\"type\":\"link_opened\",\"productId\":\"gems\",\"orderId\":\"ord_1\","
                + "\"at\":1797980000000,\"method\":\"card\"},\"step\":\"" + step + "\"}";
    }

    private static String closed(String status) {
        return "{\"v\":1,\"type\":\"closed\",\"result\":{\"status\":\"" + status + "\"}}";
    }

    private void assertResult(BuyResult.Status status, String orderId, String reason) {
        assertEquals(1, results.size());
        assertEquals(status, results.get(0).status);
        assertEquals(orderId, results.get(0).orderId);
        assertEquals(reason, results.get(0).reason);
    }

    private WebView web() {
        return (WebView) ((ViewGroup) ((ViewGroup) sheet.get().findViewById(android.R.id.content)).getChildAt(0)).getChildAt(0);
    }

    private PagePanel page() {
        ViewGroup root = (ViewGroup) web().getParent();
        View last = root.getChildAt(root.getChildCount() - 1);
        return last instanceof PagePanel ? (PagePanel) last : null;
    }

    /** Страницы оплаты в панели, верхняя последняя. */
    private List<WebView> pages() {
        List<WebView> found = new ArrayList<>();
        collect(page(), found);
        return found;
    }

    private static void collect(View v, List<WebView> found) {
        if (v instanceof WebView) found.add((WebView) v);
        else if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) collect(((ViewGroup) v).getChildAt(i), found);
    }

    private static String lastScript() {
        return scripts().get(scripts().size() - 1);
    }

    private static List<String> scripts() {
        return Recorder.scripts;
    }

    private static void idle() {
        shadowOf(Looper.getMainLooper()).idle();
    }
}
