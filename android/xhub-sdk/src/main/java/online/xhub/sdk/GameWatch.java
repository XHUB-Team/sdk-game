package online.xhub.sdk;

import android.app.Activity;
import android.app.Application;
import android.os.Bundle;

/** Где сейчас активность игры, которая покупает. Помнит её класс, а саму активность только пока та на экране. */
final class GameWatch implements Application.ActivityLifecycleCallbacks {
    final String gameClass;
    private final Application app;
    private final Purchase purchase;
    Activity shown;
    /** Игру закрыли насовсем: возвращать панель некуда. */
    boolean closed;

    GameWatch(Application app, String gameClass, Purchase purchase) {
        this.app = app;
        this.gameClass = gameClass;
        this.purchase = purchase;
        app.registerActivityLifecycleCallbacks(this);
    }

    void stop() {
        app.unregisterActivityLifecycleCallbacks(this);
        shown = null;
    }

    @Override
    public void onActivityResumed(Activity a) {
        if (!a.getClass().getName().equals(gameClass)) return;
        shown = a;
        closed = false;
        purchase.reopen();
    }

    @Override
    public void onActivityPaused(Activity a) {
        if (a == shown) shown = null;
    }

    @Override
    public void onActivityDestroyed(Activity a) {
        if (!a.getClass().getName().equals(gameClass) || !a.isFinishing()) return;
        closed = true;
        if (purchase.lost) purchase.settle(null);
    }

    @Override
    public void onActivityCreated(Activity a, Bundle saved) {}

    @Override
    public void onActivityStarted(Activity a) {}

    @Override
    public void onActivityStopped(Activity a) {}

    @Override
    public void onActivitySaveInstanceState(Activity a, Bundle out) {}
}
