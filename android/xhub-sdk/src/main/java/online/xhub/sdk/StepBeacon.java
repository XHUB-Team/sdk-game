package online.xhub.sdk;

import android.net.Uri;
import android.util.Log;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Pattern;

/** Шаг окна в воронку X-Hub: странице панели сеть закрыта, поэтому POST делает библиотека. Ошибки только в журнал. */
final class StepBeacon {
    private static final Pattern PATH = Pattern.compile("/p/[0-9a-fA-F-]{36}/step");

    private StepBeacon() {}

    static boolean allowed(String url) {
        if (url == null || !Links.isPayment(url)) return false;
        String path = Uri.parse(url).getPath();
        return path != null && PATH.matcher(path).matches();
    }

    static void send(String url) {
        try {
            HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
            try {
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(5_000);
                connection.setReadTimeout(5_000);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(0);
                connection.getOutputStream().close();
                Log.d("XHubPay", "step " + Uri.parse(url).getQueryParameter("e") + " " + connection.getResponseCode());
            } finally {
                connection.disconnect();
            }
        } catch (IOException e) {
            Log.d("XHubPay", "step failed " + e);
        }
    }
}
