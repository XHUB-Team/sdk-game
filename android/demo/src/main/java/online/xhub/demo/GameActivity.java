package online.xhub.demo;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import online.xhub.sdk.BuyResult;
import online.xhub.sdk.DemoBench;
import online.xhub.sdk.Display;
import online.xhub.sdk.XHubPay;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * Игра глазами разработчика: одна настройка, одна команда «купить», один ответ. Самоцветы выдаёт и считает сервер
 * игры (здесь пример из examples/node), игра их только читает.
 */
public final class GameActivity extends Activity {
    /** После PENDING оплата ещё может прийти: столько игра перечитывает самоцветы. */
    private static final long WATCH_MS = 120_000;

    private final Executor network = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable watcher = this::watch;
    private volatile String token;
    private TextView gems;
    private TextView log;
    private long watchUntil;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        drawGame();
        token = getSharedPreferences("demo", MODE_PRIVATE).getString("token", null);
        DemoBench.configure(DemoApplication.SERVER, () -> token);
        XHubPay.onEvent(e -> Log.d("XHubDemo", e.type + " " + e.orderId + " " + e.screen));
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    private void buy(String productId, String title, String description, String icon) {
        log.setText("панель открыта");
        XHubPay.buy(this, productId, new Display(title, description, icon), this::onResult);
    }

    /** Картинка товара: настоящая игра отдаёт https-адрес или data:image/png;base64 из своих ресурсов. */
    private static String gemIcon(int color) {
        Bitmap bitmap = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(0xFF1D2433);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(color);
        Path gem = new Path();
        gem.moveTo(64, 20);
        gem.lineTo(108, 56);
        gem.lineTo(64, 112);
        gem.lineTo(20, 56);
        gem.close();
        canvas.drawPath(gem, paint);
        ByteArrayOutputStream png = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, png);
        return "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP);
    }

    private void onResult(BuyResult result) {
        log.setText("ответ SDK: " + result.status
                + (result.orderId == null ? "" : "\nзаказ " + result.orderId)
                + (result.reason == null ? "" : "\nпричина " + result.reason));
        watchUntil = result.status == BuyResult.Status.PENDING ? SystemClock.elapsedRealtime() + WATCH_MS : 0;
        watch();
    }

    private void watch() {
        refresh();
        main.removeCallbacks(watcher);
        if (SystemClock.elapsedRealtime() < watchUntil) main.postDelayed(watcher, 3_000);
    }

    private void refresh() {
        network.execute(() -> {
            String text;
            try {
                text = "Самоцветы: " + balance();
            } catch (IOException | JSONException e) {
                text = "Сервер игры недоступен";
            }
            String shown = text;
            main.post(() -> gems.setText(shown));
        });
    }

    /** В настоящей игре пропуск выдаёт вход игрока, здесь пример сервера регистрирует его сам. */
    private int balance() throws IOException, JSONException {
        if (token == null) register();
        HttpURLConnection me = open("/me");
        if (me.getResponseCode() == 401) {
            me.disconnect();
            token = null;
            register();
            me = open("/me");
        }
        return read(me, 200).getInt("gems");
    }

    private void register() throws IOException, JSONException {
        HttpURLConnection c = open("/players");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        try (OutputStream out = c.getOutputStream()) {
            out.write("{\"phone\":\"+79001234567\",\"email\":\"player@example.com\"}".getBytes(StandardCharsets.UTF_8));
        }
        token = read(c, 201).getString("token");
        getSharedPreferences("demo", MODE_PRIVATE).edit().putString("token", token).apply();
    }

    private HttpURLConnection open(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(DemoApplication.SERVER + path).openConnection();
        c.setConnectTimeout(5_000);
        c.setReadTimeout(5_000);
        if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
        return c;
    }

    private static JSONObject read(HttpURLConnection c, int expected) throws IOException, JSONException {
        try {
            if (c.getResponseCode() != expected) throw new IOException("status " + c.getResponseCode());
            try (InputStream in = c.getInputStream()) {
                Scanner body = new Scanner(in, "UTF-8").useDelimiter("\\A");
                return new JSONObject(body.hasNext() ? body.next() : "");
            }
        } finally {
            c.disconnect();
        }
    }

    private void drawGame() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[] {0xFF1B2B4B, 0xFF4B2A6B}));
        gems = text("Самоцветы: ...", 20);
        log = text("покупок не было", 16);
        // Ответ занимает до трёх строк: экран не должен подпрыгивать, когда он приходит.
        log.setMinLines(3);
        root.addView(text("Игра", 28));
        root.addView(gems);
        root.addView(product("gems_100", "100 самоцветов", "Небольшой мешочек", gemIcon(0xFF4BCACA)), wrap());
        root.addView(product("gems_550", "550 самоцветов", "Сундук", null), wrap());
        // Несуществующий адрес нарочно: окно покажет свой значок.
        root.addView(product("gems_1200", "1200 самоцветов", "Хранилище", "https://invalid.invalid/gem.png"), wrap());
        root.addView(log);
        setContentView(root);
    }

    private Button product(String id, String title, String description, String icon) {
        Button button = new Button(this);
        button.setText("Купить " + title);
        button.setAllCaps(false);
        button.setOnClickListener(v -> buy(id, title, description, icon));
        return button;
    }

    private static LinearLayout.LayoutParams wrap() {
        return new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    }

    private TextView text(String value, int sp) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(sp);
        t.setTextColor(Color.WHITE);
        t.setGravity(Gravity.CENTER);
        t.setPadding(24, 24, 24, 24);
        return t;
    }
}
