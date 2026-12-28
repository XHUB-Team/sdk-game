package online.xhub.sdk;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * Сюда ведёт ссылка возврата со страницы оплаты. Из ссылки ничего не читается: возврат только убирает вкладку
 * и поднимает игру, а исход панель тут же спрашивает у сервера игры.
 */
public final class ReturnActivity extends Activity {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Задачи игры нет (её закрыли, пока игрок платил в банке): запускаем игру как с рабочего стола.
        Intent next = isTaskRoot()
                ? getPackageManager().getLaunchIntentForPackage(getPackageName())
                : new Intent(this, SheetActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (next != null) startActivity(next);
        finish();
    }
}
