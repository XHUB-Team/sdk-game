package online.xhub.sdk;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

final class StepQueue {
    private static final int AT_ONCE = 50;

    static Executor network = Executors.newSingleThreadExecutor();

    private final GameServer server;
    private final List<JSONObject> unsent = new ArrayList<>();
    private boolean fresh;

    StepQueue(GameServer server) {
        this.server = server;
    }

    void add(JSONObject event) {
        if ("paid".equals(event.optString("type"))) return;
        synchronized (this) {
            unsent.add(event);
            fresh = true;
        }
        network.execute(this::send);
    }

    private void send() {
        for (List<JSONObject> batch = next(); !batch.isEmpty(); batch = next()) {
            int status = server.steps(batch);
            if (status != 0 && status != 429 && status < 500) drop(batch.size());
        }
    }

    private synchronized List<JSONObject> next() {
        int count = fresh ? Math.min(unsent.size(), AT_ONCE) : 0;
        fresh = false;
        return new ArrayList<>(unsent.subList(0, count));
    }

    private synchronized void drop(int count) {
        unsent.subList(0, count).clear();
        if (!unsent.isEmpty()) fresh = true;
    }
}
