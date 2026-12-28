package online.xhub.sdk;

/** Что показать игроку в панели. Цены здесь нет: её называет сервер игры в заказе. */
public final class Display {
    public final String title;
    public final String description;
    /** Картинка товара: https или data:image/png|jpeg|webp;base64 до 1 МБ. SDK её не перерисовывает. */
    public final String icon;

    public Display(String title, String description) {
        this(title, description, null);
    }

    public Display(String title, String description, String icon) {
        this.title = title;
        this.description = description;
        this.icon = icon;
    }
}
