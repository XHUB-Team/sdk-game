package online.xhub.sdk;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import java.net.URISyntaxException;

/** Что уходит с экрана панели: ссылки банка в его приложение. Браузер не открывается никогда. */
final class PaymentPage {
    static final String RETURN_SCHEME = "xhub-game";

    private PaymentPage() {}

    /** Ссылка СБП в приложении банка. false: приложения нет, страницу покажет панель. */
    static boolean openBank(Activity activity, String url) {
        return Links.isBank(url) && Build.VERSION.SDK_INT >= 30 && start(activity, inApplication(new Intent(Intent.ACTION_VIEW, Uri.parse(url))));
    }

    /** Банк, который игрок выбрал в панели. false: его приложения на телефоне нет. */
    static boolean openBankApp(Activity activity, String url) {
        return start(activity, inApplication(new Intent(Intent.ACTION_VIEW, Uri.parse(url))));
    }

    /** Страница оплаты зовёт приложение: банк, SberPay, intent://. Нет такого приложения: игрок остаётся на странице. */
    static void openApplication(Activity activity, Uri uri) {
        try {
            start(activity, inApplication(Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)));
        } catch (URISyntaxException | ActivityNotFoundException ignored) {
            // Игроку открывать нечего.
        }
    }

    /** Ссылка ведёт обратно в игру: своей схемой или интентом с ней. */
    static boolean isReturn(Uri uri) {
        if (RETURN_SCHEME.equals(uri.getScheme())) return true;
        try {
            return "intent".equals(uri.getScheme()) && RETURN_SCHEME.equals(Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).getScheme());
        } catch (URISyntaxException e) {
            return false;
        }
    }

    /** Страница не выбирает экран чужого приложения, не раздаёт ему прав на файлы игры и не открывает браузер. */
    private static Intent inApplication(Intent intent) {
        intent.addCategory(Intent.CATEGORY_BROWSABLE).setComponent(null);
        intent.setSelector(null);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        String scheme = intent.getScheme();
        if (scheme == null || "file".equals(scheme) || "content".equals(scheme) || "javascript".equals(scheme)) throw new ActivityNotFoundException();
        if ("https".equals(scheme) || "http".equals(scheme)) {
            if (Build.VERSION.SDK_INT < 30) throw new ActivityNotFoundException();
            intent.addFlags(Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER);
        }
        return intent;
    }

    private static boolean start(Activity activity, Intent intent) {
        try {
            activity.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
        }
    }
}
