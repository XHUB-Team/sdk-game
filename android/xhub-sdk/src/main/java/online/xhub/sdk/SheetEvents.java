package online.xhub.sdk;

/** Слушатель шагов окна. Зовётся на главном потоке Android. */
public interface SheetEvents {
    void onEvent(SheetEvent event);
}
