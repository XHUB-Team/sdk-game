package online.xhub.sdk;

import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.Callable;

/** Сервер игры: три ручки заказа и шаги панели, те же, что у веб-панели. Зовётся в фоновом потоке. */
final class GameServer {
    /** Чтение заказа обязано уложиться в 10 секунд от возврата игрока до экрана успеха, поэтому зависшее соединение бросаем рано. */
    private static final int GET_TIMEOUT_MS = 4_000;
    private static final int POST_TIMEOUT_MS = 15_000;
    private static final int MAX_BODY = 64 * 1024;

    static final class Reply {
        /** 0: ответа не было. */
        final int status;
        final JSONObject body;

        Reply(int status, JSONObject body) {
            this.status = status;
            this.body = body;
        }

        boolean ok() {
            return status >= 200 && status < 300;
        }
    }

    final String baseUrl;
    private final PlayerToken token;
    volatile String lastToken;

    GameServer(String baseUrl, PlayerToken token) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.token = token;
    }

    /** Адрес возврата по договору: на хосте сервера игры, путь кончается на /return. Страница там нужна только для браузера. */
    boolean isReturn(Uri uri) {
        Uri mine = Uri.parse(baseUrl);
        return mine.getScheme().equals(uri.getScheme()) && mine.getAuthority().equals(uri.getAuthority()) && "return".equals(uri.getLastPathSegment());
    }

    Reply request(String action, JSONObject body) {
        try {
            String order = "/orders/" + Uri.encode(body.optString("orderId"));
            switch (action) {
                case "create":
                    return send("POST", "/orders", () -> new JSONObject().put("productId", body.optString("productId")));
                case "pay":
                    return send("POST", order + "/pay", () -> new JSONObject().put("method", body.optString("method")));
                default:
                    return send("GET", order, null);
            }
        } catch (Exception e) {
            return new Reply(0, null);
        }
    }

    int steps(List<JSONObject> steps) {
        try {
            return send("POST", "/steps", () -> new JSONObject().put("sentAt", System.currentTimeMillis()).put("steps", new JSONArray(steps))).status;
        } catch (Exception e) {
            return 0;
        }
    }

    private Reply send(String method, String path, Callable<JSONObject> body) throws Exception {
        String pass = token.get();
        if (pass == null) return new Reply(401, null);
        lastToken = pass;
        HttpURLConnection c = (HttpURLConnection) new URL(baseUrl + path).openConnection();
        try {
            int timeout = body == null ? GET_TIMEOUT_MS : POST_TIMEOUT_MS;
            c.setRequestMethod(method);
            c.setConnectTimeout(timeout);
            c.setReadTimeout(timeout);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestProperty("Authorization", "Bearer " + pass);
            if (body != null) {
                byte[] bytes = body.call().toString().getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) {
                    out.write(bytes);
                }
            }
            int status = c.getResponseCode();
            return new Reply(status, json(status >= 400 ? c.getErrorStream() : c.getInputStream()));
        } finally {
            c.disconnect();
        }
    }

    private static JSONObject json(InputStream stream) throws IOException {
        if (stream == null) return null;
        try (InputStream in = stream) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            for (int n; (n = in.read(chunk)) > 0; ) {
                if (buf.size() + n > MAX_BODY) throw new IOException("answer is larger than " + MAX_BODY);
                buf.write(chunk, 0, n);
            }
            return new JSONObject(buf.toString("UTF-8"));
        } catch (JSONException e) {
            return null;
        }
    }
}
