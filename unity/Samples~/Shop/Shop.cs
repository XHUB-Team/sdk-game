using UnityEngine;
using XHub;

/// <summary>Повесьте на объект сцены и назначьте Buy своей кнопке покупки.</summary>
public sealed class Shop : MonoBehaviour
{
    void Start()
    {
        XHubPay.Configure("https://game.example.com/api", () => PlayerPrefs.GetString("player_token"));
        XHubPay.OnEvent(step => Debug.Log($"{step.Type} {step.ProductId} {step.Method} {step.Screen}"));
    }

    public void Buy() => XHubPay.Buy("gems_100", new ProductDisplay("100 самоцветов", "Небольшой мешочек"), OnBought);

    void OnBought(BuyResult result)
    {
        Debug.Log($"{result.Status} {result.Reason}");
        // Товар выдаёт сервер игры: после любого ответа перечитайте у него инвентарь.
        if (result.Status != BuyStatus.Failed) RefreshInventory();
    }

    void RefreshInventory() { }
}
