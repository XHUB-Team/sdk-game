package online.xhub.sdk;

/** Пропуск игрока для сервера игры. Зовётся в фоновом потоке перед каждым запросом, может ходить в сеть. */
public interface PlayerToken {
    String get() throws Exception;
}
