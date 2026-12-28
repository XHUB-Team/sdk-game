package online.xhub.sdk;

/** Единственный ответ на покупку. Приходит один раз, в главном потоке Android. */
public interface Callback {
    void onResult(BuyResult result);
}
