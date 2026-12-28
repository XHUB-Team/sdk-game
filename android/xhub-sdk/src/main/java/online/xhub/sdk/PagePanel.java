package online.xhub.sdk;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.MutableContextWrapper;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Message;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.WindowManager;
import android.view.animation.PathInterpolator;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Страница оплаты внутри панели: белая панель растягивается вверх, под узкой строкой с адресом живёт мини-браузер.
 * Его WebView отдельный от WebView панели: моста с игрой у чужой страницы нет.
 */
final class PagePanel extends FrameLayout {
    interface Host {
        /** Страница свернулась или закрылась, панель под ней снова видна. */
        void onPageFolded();

        /** Банк вернул игрока на хост ссылки оплаты. Исход скажет заказ, но спросить его пора сейчас. */
        void onPageReturned();

        /** Страница больше не работает, её пора убрать. */
        void onPageLost();

        /** true: ссылка не для страницы, её взяло приложение банка или она ведёт обратно в игру. */
        boolean takes(Uri uri);
    }

    /** Высота сложенной панели в src/web/styles.ts (--compact): с неё начинается движение. */
    private static final int COMPACT_DP = 188;
    private static final int MAX_WIDTH_DP = 480;
    private static final int MOVE_MS = 480;
    private static final int FADE_MS = 360;
    private static final PathInterpolator MOVE = new PathInterpolator(.32f, .72f, 0, 1);
    private static final PathInterpolator FADE = new PathInterpolator(.33f, 0, .2f, 1);
    /** Светлая тема src/web/styles.ts: --bg, --text, --text-dim, --line-strong, --accent-fill. */
    private static final int BG = 0xFFF5F5F6;
    private static final int TEXT = 0xFF14171D;
    private static final int TEXT_DIM = 0xFF55555E;
    private static final int LINE = 0x2916161A;
    private static final int ACCENT = 0xFF2A75D8;
    /** Соединение принято, а страницы нет: после этого срока игрок видит текст, а не белый лист. */
    static final int PATIENCE_MS = 15_000;

    private Host host;
    private final MutableContextWrapper context;
    private final LinearLayout card;
    private final FrameLayout bar;
    private final FrameLayout body;
    private final TextView address;
    private final View progress;
    private final LinearLayout failure;
    /** Страница и всплывающие окна банка над ней. */
    private final Deque<WebView> pages = new ArrayDeque<>();
    private final Runnable giveUp = this::fail;
    private String start;
    private AlertDialog question;
    private boolean shown;
    /** Страница ушла с хоста ссылки оплаты: к провайдеру или в банк. */
    private boolean away;
    private boolean open;

    PagePanel(Activity activity, Host host) {
        this(new MutableContextWrapper(activity), host);
    }

    private PagePanel(MutableContextWrapper context, Host host) {
        super(context);
        this.context = context;
        this.host = host;
        // Касание игры над панелью сворачивает страницу. До панели под нами оно не доходит: та закрыла бы покупку.
        setOnClickListener(v -> fold());

        card = new LinearLayout(context);
        card.setClickable(true);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundColor(BG);
        card.setClipToOutline(true);
        card.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight() + dp(20), dp(20));
            }
        });
        card.setElevation(dp(16));
        card.setContentDescription(context.getString(R.string.xhub_page));

        bar = new FrameLayout(context);
        bar.setMinimumHeight(dp(56));
        bar.setOnTouchListener(new Drag());
        address = new TextView(context);
        address.setTextSize(15);
        address.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        address.setTextColor(TEXT);
        address.setCompoundDrawablePadding(dp(6));
        LayoutParams addressAt = new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL);
        addressAt.setMargins(dp(16), dp(14), dp(52), dp(12));
        bar.addView(address, addressAt);
        ImageButton close = new ImageButton(context);
        close.setImageResource(R.drawable.xhub_close);
        close.setBackgroundColor(Color.TRANSPARENT);
        close.setContentDescription(context.getString(R.string.xhub_page_close));
        close.setOnClickListener(v -> back());
        LayoutParams closeAt = new LayoutParams(dp(44), dp(44), Gravity.TOP | Gravity.END);
        closeAt.setMargins(0, dp(10), dp(4), 0);
        bar.addView(close, closeAt);
        View line = new View(context);
        line.setBackgroundColor(LINE);
        bar.addView(line, new LayoutParams(LayoutParams.MATCH_PARENT, dp(1), Gravity.BOTTOM));
        progress = new View(context);
        progress.setBackgroundColor(ACCENT);
        progress.setPivotX(0);
        bar.addView(progress, new LayoutParams(LayoutParams.MATCH_PARENT, dp(2), Gravity.BOTTOM));
        card.addView(bar);

        body = new FrameLayout(context);
        failure = failure(context);
        body.addView(failure);
        card.addView(body, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1));
        addView(card);

        View grip = new View(context);
        grip.setBackground(rounded(LINE, 16));
        LayoutParams gripAt = new LayoutParams(dp(36), dp(4), Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        gripAt.topMargin = dp(4);
        bar.addView(grip, gripAt);
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(radius));
        return d;
    }

    private LinearLayout failure(Context context) {
        LinearLayout box = new LinearLayout(context);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(BG);
        box.setClickable(true);
        box.setPadding(dp(24), 0, dp(24), 0);
        box.setVisibility(GONE);
        box.addView(text(context, R.string.xhub_page_failed, 18, TEXT));
        box.addView(text(context, R.string.xhub_page_failed_note, 14, TEXT_DIM));
        Button retry = new Button(context);
        retry.setText(R.string.xhub_page_retry);
        retry.setAllCaps(false);
        retry.setTextSize(16);
        retry.setTextColor(Color.WHITE);
        retry.setStateListAnimator(null);
        retry.setBackground(rounded(ACCENT, 14));
        retry.setOnClickListener(v -> {
            failure.setVisibility(GONE);
            waitForPage();
            // Пока ни одна страница не показалась, перезагружать браузеру нечего.
            if (shown) pages.getLast().reload();
            else pages.getLast().loadUrl(start);
        });
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, dp(48));
        at.topMargin = dp(16);
        box.addView(retry, at);
        return box;
    }

    private TextView text(Context context, int id, int size, int color) {
        TextView t = new TextView(context);
        t.setText(id);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    /** Панель под нами и страница в нас стоят на одном месте, поэтому это выглядит движением одной панели. */
    void open(String url) {
        start = url;
        addPage().loadUrl(url);
        waitForPage();
        addOnLayoutChangeListener(new OnLayoutChangeListener() {
            @Override
            public void onLayoutChange(View v, int l, int t, int r, int b, int ol, int ot, int or, int ob) {
                removeOnLayoutChangeListener(this);
                rise();
            }
        });
    }

    boolean isOpen() {
        return open;
    }

    /** Встать в новую панель: система закрыла прежнюю, а страница банка в этом процессе осталась. */
    void attach(ViewGroup root, Activity activity, Host host) {
        context.setBaseContext(activity);
        this.host = host;
        root.addView(this);
    }

    /** Панель закрывается без страницы: страница ждёт следующую и прежнюю не держит. */
    void detach(Host host) {
        this.host = host;
        if (question != null) question.cancel();
        if (getParent() != null) ((ViewGroup) getParent()).removeView(this);
        context.setBaseContext(context.getApplicationContext());
    }

    /** Растянуться от сложенной панели. Второй раз показывает ту же страницу с тем, что игрок уже ввёл. */
    void rise() {
        open = true;
        pages.getFirst().setVisibility(VISIBLE);
        setVisibility(VISIBLE);
        card.setTranslationY(folded());
        card.animate().translationY(0).setDuration(MOVE_MS).setInterpolator(MOVE).withEndAction(null);
        fade(0, 1);
    }

    /** Сложиться до панели и спрятаться. */
    void fold() {
        if (!open) return;
        shrink(() -> setVisibility(GONE));
        host.onPageFolded();
    }

    /** Сложиться до панели и исчезнуть совсем. */
    void close() {
        removeCallbacks(giveUp);
        // Вне экрана движения нет, и его конца можно не дождаться.
        if (open && isAttachedToWindow()) shrink(this::destroy);
        else destroy();
        host.onPageFolded();
    }

    private void shrink(Runnable then) {
        open = false;
        getContext().getSystemService(InputMethodManager.class).hideSoftInputFromWindow(getWindowToken(), 0);
        fade(1, 0);
        card.animate().translationY(folded()).setDuration(MOVE_MS).setInterpolator(MOVE).withEndAction(then);
    }

    private void fade(float from, float to) {
        for (View v : new View[] {bar, body}) {
            v.setAlpha(from);
            v.animate().alpha(to).setDuration(FADE_MS).setInterpolator(FADE);
        }
    }

    void destroy() {
        removeCallbacks(giveUp);
        if (question != null) question.cancel();
        while (!pages.isEmpty()) drop(pages.removeLast());
        if (getParent() != null) ((ViewGroup) getParent()).removeView(this);
    }

    private boolean isHome(String url) {
        return Uri.parse(start).getHost().equals(Uri.parse(url).getHost());
    }

    private float folded() {
        return Math.max(0, card.getHeight() - dp(COMPACT_DP));
    }

    /** Назад по истории страницы, потом закрыть окно банка над ней, потом свернуть панель. */
    void back() {
        WebView top = pages.getLast();
        if (failure.getVisibility() != VISIBLE && top.canGoBack()) top.goBack();
        else if (failure.getVisibility() != VISIBLE && pages.size() > 1) drop(pages.removeLast());
        else fold();
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        int width = MeasureSpec.getSize(widthSpec);
        int height = MeasureSpec.getSize(heightSpec);
        LayoutParams at = (LayoutParams) card.getLayoutParams();
        at.width = Math.min(width, dp(MAX_WIDTH_DP));
        at.gravity = Gravity.CENTER_HORIZONTAL;
        // Игра видна сверху полоской 44dp вместе со строкой состояния; на низком телефоне и лёжа всё место у страницы.
        // Считаем по экрану, а не по окну: в разделённом экране полоска остаётся.
        int statusBar = ((View) getParent()).getPaddingTop();
        at.topMargin = gapAbove(screen(getContext()), statusBar) - statusBar;
        super.onMeasure(widthSpec, heightSpec);
    }

    static DisplayMetrics screen(Context context) {
        DisplayMetrics screen = new DisplayMetrics();
        context.getSystemService(WindowManager.class).getDefaultDisplay().getRealMetrics(screen);
        return screen;
    }

    /** Сколько экрана остаётся над страницей вместе со строкой состояния. */
    static int gapAbove(DisplayMetrics screen, int statusBar) {
        boolean small = screen.heightPixels < 700 * screen.density || screen.widthPixels > screen.heightPixels;
        return small ? statusBar : Math.round(Math.max(44 * screen.density, statusBar + 12 * screen.density));
    }

    /** Клавиатура поднимает низ страницы, а не закрывает поле карты. */
    void setKeyboard(int height) {
        card.setPadding(0, 0, 0, height);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView addPage() {
        WebView page = new WebView(getContext());
        WebSettings s = page.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportMultipleWindows(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        // Подтверждение банка живёт во фрейме на чужом адресе и без своих кук не проходит.
        CookieManager.getInstance().setAcceptThirdPartyCookies(page, true);
        page.setWebViewClient(new Page());
        page.setWebChromeClient(new Windows());
        pages.addLast(page);
        body.addView(page, body.getChildCount() - 1);
        return page;
    }

    private void drop(WebView page) {
        body.removeView(page);
        page.destroy();
    }

    private void waitForPage() {
        progress.setAlpha(1);
        progress.setScaleX(.05f);
        removeCallbacks(giveUp);
        postDelayed(giveUp, PATIENCE_MS);
    }

    private void fail() {
        removeCallbacks(giveUp);
        progress.setAlpha(0);
        failure.setVisibility(VISIBLE);
        failure.bringToFront();
    }

    /** Адрес того, что игрок видит, а не ссылки из заказа. Замок только у https. */
    private void showAddress(String url) {
        Uri uri = Uri.parse(url);
        address.setText(uri.getAuthority());
        address.setCompoundDrawablesRelativeWithIntrinsicBounds("https".equals(uri.getScheme()) ? R.drawable.xhub_lock : 0, 0, 0, 0);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    /** Смахивание за шапку. Пороги те же, что у панели в src/web/sheet.ts: треть высоты или быстрый рывок. */
    private final class Drag implements OnTouchListener {
        private float startY;
        private float lastY;
        private long lastTime;
        private float speed;

        @SuppressLint("ClickableViewAccessibility")
        @Override
        public boolean onTouch(View v, MotionEvent e) {
            float y = e.getRawY();
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    startY = lastY = y;
                    lastTime = e.getEventTime();
                    speed = 0;
                    return true;
                case MotionEvent.ACTION_MOVE:
                    long passed = e.getEventTime() - lastTime;
                    if (passed > 0) speed = (y - lastY) / passed;
                    lastY = y;
                    lastTime = e.getEventTime();
                    card.setTranslationY(Math.max(0, y - startY));
                    return true;
                default:
                    float moved = Math.max(0, y - startY);
                    if (moved > card.getHeight() * .3f || (moved > dp(24) && speed > dp(600) / 1000f)) fold();
                    else card.animate().translationY(0).setDuration(MOVE_MS).setInterpolator(MOVE).withEndAction(null);
                    return true;
            }
        }
    }

    private final class Page extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return host.takes(request.getUrl());
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            // Возврат ответом на отправку формы мимо shouldOverrideUrlLoading.
            if (host.takes(Uri.parse(url))) view.stopLoading();
            else if (view == pages.peekFirst() && away && isHome(url)) {
                view.setVisibility(INVISIBLE);
                fold();
            }
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            if (view == pages.peekLast()) showAddress(url);
            // Окна банка поверх страницы не в счёт: возвращается сама страница.
            if (view != pages.peekFirst()) return;
            String here = Uri.parse(url).getHost();
            if (here == null) return;
            boolean home = isHome(url);
            if (home && away) host.onPageReturned();
            away = !home;
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            shown = true;
            removeCallbacks(giveUp);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) fail();
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            fail();
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            host.onPageLost();
            return true;
        }
    }

    /** Окна, которые страница открывает сама (target=_blank, подтверждение банка), остаются в этой же панели. */
    private final class Windows extends WebChromeClient {
        @Override
        public void onProgressChanged(WebView view, int percent) {
            progress.setScaleX(Math.max(5, percent) / 100f);
            progress.animate().alpha(percent < 100 ? 1 : 0).setDuration(percent < 100 ? 0 : 240);
        }

        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message result) {
            ((WebView.WebViewTransport) result.obj).setWebView(addPage());
            result.sendToTarget();
            return true;
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            return ask(url, message, false, null, result);
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            return ask(url, message, true, null, result);
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String value, JsPromptResult result) {
            EditText field = new EditText(getContext());
            field.setText(value);
            return ask(url, message, true, field, result);
        }

        /** Уйти со страницы не спрашиваем: переход начал сам игрок или банк. */
        @Override
        public boolean onJsBeforeUnload(WebView view, String url, String message, JsResult result) {
            result.confirm();
            return true;
        }

        @Override
        public void onCloseWindow(WebView window) {
            if (pages.size() < 2 || !pages.remove(window)) return;
            drop(window);
            String url = pages.getLast().getUrl();
            if (url != null) showAddress(url);
        }
    }

    /**
     * Вопрос страницы: alert, confirm, prompt. WebView сам задаёт их только из Activity, а здесь контекст сменный,
     * и он молча ответил бы банку «нет» (android.webkit.JsDialogHelper).
     */
    private boolean ask(String url, String message, boolean choice, EditText field, JsResult result) {
        if (!isAttachedToWindow()) {
            result.cancel();
            return true;
        }
        AlertDialog.Builder dialog = new AlertDialog.Builder(getContext())
                .setTitle(Uri.parse(url).getHost())
                .setMessage(message)
                .setView(field)
                .setPositiveButton(android.R.string.ok, (d, which) -> {
                    if (field != null) ((JsPromptResult) result).confirm(field.getText().toString());
                    else result.confirm();
                })
                .setOnCancelListener(d -> result.cancel())
                .setOnDismissListener(d -> question = null);
        if (choice) dialog.setNegativeButton(android.R.string.cancel, (d, which) -> d.cancel());
        question = dialog.show();
        return true;
    }
}
