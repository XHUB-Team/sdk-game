package online.xhub.sdk;

import org.json.JSONException;
import org.json.JSONObject;

/** Сообщения моста v1 между панелью и приложением. */
final class Bridge {
    private static final int MAX_LENGTH = 16 * 1024;

    private Bridge() {}

    /** Сообщение панели или null, если форма чужая. Поля известных типов уже проверены. */
    static JSONObject parse(String json) {
        if (json == null || json.length() > MAX_LENGTH) return null;
        try {
            JSONObject m = new JSONObject(json);
            return m.optInt("v") == 1 && known(m) ? m : null;
        } catch (JSONException e) {
            return null;
        }
    }

    private static boolean known(JSONObject m) {
        switch (m.optString("type")) {
            case "request":
                return m.opt("id") instanceof Integer && request(m.optString("action"), m.optJSONObject("body"));
            case "open_url":
                return text(m, "url");
            case "closed":
                return m.optJSONObject("result") != null;
            case "event":
                return m.optJSONObject("event") != null;
            default:
                return false;
        }
    }

    private static boolean request(String action, JSONObject body) {
        if (body == null) return false;
        switch (action) {
            case "create":
                return text(body, "productId");
            case "pay":
                return text(body, "orderId") && ("sbp".equals(body.opt("method")) || "card".equals(body.opt("method")));
            case "get":
                return text(body, "orderId");
            default:
                return false;
        }
    }

    private static boolean text(JSONObject o, String name) {
        return o.opt(name) instanceof String && !o.optString(name).isEmpty();
    }

    static JSONObject message(String type) {
        try {
            return new JSONObject().put("v", 1).put("type", type);
        } catch (JSONException e) {
            throw new AssertionError(e);
        }
    }

    static JSONObject open(Purchase p) throws JSONException {
        JSONObject display = new JSONObject().put("title", p.display.title).put("description", p.display.description).putOpt("icon", p.display.icon);
        return message("open").put("productId", p.productId).put("display", display).putOpt("orderId", p.orderId).putOpt("attemptId", p.attemptId);
    }

    static JSONObject reply(int id, GameServer.Reply r) throws JSONException {
        JSONObject m = message("reply").put("id", id).put("ok", r.ok()).put("body", r.body == null ? JSONObject.NULL : r.body);
        return r.status == 0 ? m : m.put("status", r.status);
    }

    static JSONObject failed(String reason) {
        try {
            return new JSONObject().put("status", "failed").put("reason", reason);
        } catch (JSONException e) {
            throw new AssertionError(e);
        }
    }
}
