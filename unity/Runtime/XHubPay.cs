using System;
using System.Threading;
using UnityEngine;
using UnityEngine.Scripting;
#if UNITY_IOS && !UNITY_EDITOR
using System.Runtime.InteropServices;
using AOT;
#endif

namespace XHub
{
    public enum BuyStatus
    {
        /// <summary>Сервер игры видит заказ оплаченным: заберите товар у него.</summary>
        Paid,
        /// <summary>Денег не будет: игрок передумал до оплаты или заказ закрыт.</summary>
        Closed,
        /// <summary>Платёж создан и ещё может пройти: спросите сервер позже.</summary>
        Pending,
        /// <summary>Покупка не состоялась, причина в Reason.</summary>
        Failed,
    }

    public sealed class BuyResult
    {
        public readonly BuyStatus Status;
        public readonly string OrderId;
        public readonly string Reason;

        public BuyResult(BuyStatus status, string orderId, string reason)
        {
            Status = status;
            OrderId = orderId;
            Reason = reason;
        }
    }

    /// <summary>Что показать игроку в панели. Цены здесь нет: её называет сервер игры в заказе.</summary>
    public readonly struct ProductDisplay
    {
        public readonly string Title;
        public readonly string Description;
        /// <summary>Картинка товара: https или data:image/png|jpeg|webp;base64 до 1 МБ. Без неё панель рисует свой значок.</summary>
        public readonly string Icon;

        public ProductDisplay(string title, string description, string icon = null)
        {
            Title = title;
            Description = description;
            Icon = icon;
        }
    }

    public sealed class SheetEvent
    {
        public readonly string Type;
        public readonly string ProductId;
        public readonly string AttemptId;
        public readonly string OrderId;
        public readonly string Method;
        public readonly string Screen;
        public readonly long At;

        public SheetEvent(string type, string productId, string attemptId, string orderId, string method, string screen, long at)
        {
            Type = type;
            ProductId = productId;
            AttemptId = attemptId;
            OrderId = orderId;
            Method = method;
            Screen = screen;
            At = at;
        }
    }

    /// <summary>Настроить один раз, дальше покупать одной командой. Все вызовы из главного потока Unity, ответ в нём же.</summary>
    public static class XHubPay
    {
        static Func<string> playerToken;
        static Action<SheetEvent> listener;
        static SynchronizationContext listenerThread;

        /// <param name="serverUrl">Адрес сервера игры, у которого есть /orders.</param>
        /// <param name="token">Пропуск игрока. Спрашивается в главном потоке перед каждой покупкой.</param>
        public static void Configure(string serverUrl, Func<string> token)
        {
            playerToken = token;
#if UNITY_ANDROID && !UNITY_EDITOR
            using (var sdk = new AndroidJavaClass("online.xhub.sdk.XHubPay")) sdk.CallStatic("configure", serverUrl, new Token());
#elif UNITY_IOS && !UNITY_EDITOR
            xhub_configure(serverUrl);
#endif
        }

        public static void OnEvent(Action<SheetEvent> heard)
        {
            listener = heard;
            if (heard == null) return;
            listenerThread = SynchronizationContext.Current;
#if UNITY_ANDROID && !UNITY_EDITOR
            using (var sdk = new AndroidJavaClass("online.xhub.sdk.XHubPay")) sdk.CallStatic("onEvent", new Steps());
#elif UNITY_IOS && !UNITY_EDITOR
            xhub_on_event(Stepped);
#endif
        }

        static void Hear(SheetEvent step) => listenerThread.Post(_ =>
        {
            try
            {
                listener?.Invoke(step);
            }
            catch (Exception e)
            {
                Debug.LogException(e);
            }
        }, null);

        public static void Buy(string productId, ProductDisplay display, Action<BuyResult> done)
        {
            var main = SynchronizationContext.Current;
            void Answer(BuyResult result) => main.Post(_ => done(result), null);
            if (playerToken == null)
            {
                Answer(new BuyResult(BuyStatus.Failed, null, "NOT_CONFIGURED"));
                return;
            }
#if UNITY_ANDROID && !UNITY_EDITOR
            // Пока панель открыта, Unity стоит на паузе и её главный поток не отвечает, поэтому пропуск берётся до покупки.
            Token.Current = playerToken();
            using (var player = new AndroidJavaClass("com.unity3d.player.UnityPlayer"))
            using (var activity = player.GetStatic<AndroidJavaObject>("currentActivity"))
            // Пустая строка вместо null: по null Unity не узнаёт тип аргумента и не находит конструктор.
            using (var shown = new AndroidJavaObject("online.xhub.sdk.Display", display.Title, display.Description, display.Icon ?? ""))
            using (var sdk = new AndroidJavaClass("online.xhub.sdk.XHubPay"))
            {
                sdk.CallStatic("buy", activity, productId, shown, new Callback(Answer));
            }
#elif UNITY_IOS && !UNITY_EDITOR
            // Пропуск берётся до покупки, как на Android. Отказ вроде BUSY приходит прямо из вызова.
            calling = Answer;
            xhub_buy(productId ?? "", display.Title ?? "", display.Description ?? "", display.Icon ?? "", playerToken(), Answered);
            if (calling != null)
            {
                open = calling;
                calling = null;
            }
#else
            Debug.Log($"XHubPay: покупка {productId} работает только в сборке Android или iOS");
            Answer(new BuyResult(BuyStatus.Failed, null, "UNSUPPORTED_PLATFORM"));
#endif
        }

#if UNITY_IOS && !UNITY_EDITOR
        delegate void Reply(string status, string orderId, string reason);

        [DllImport("__Internal")]
        static extern void xhub_configure(string serverUrl);

        [DllImport("__Internal")]
        static extern void xhub_buy(string productId, string title, string description, string iconOrEmpty, string playerToken, Reply callback);

        delegate void Step(string type, string productId, string attemptId, string orderId, string method, string screen, long at);

        [DllImport("__Internal")]
        static extern void xhub_on_event(Step callback);

        static readonly Step Stepped = OnStep;

        [MonoPInvokeCallback(typeof(Step))]
        static void OnStep(string type, string productId, string attemptId, string orderId, string method, string screen, long at) =>
            Hear(new SheetEvent(type, productId, attemptId, orderId, method, screen, at));

        // Ссылка на делегат живёт всё время: нативная сторона зовёт его после возврата из xhub_buy.
        static readonly Reply Answered = OnAnswer;
        /// <summary>Покупка, что ждёт ответа, и покупка внутри вызова xhub_buy: функция ответа у них одна.</summary>
        static Action<BuyResult> open, calling;

        [MonoPInvokeCallback(typeof(Reply))]
        static void OnAnswer(string status, string orderId, string reason)
        {
            // BUSY и отказ без открытой покупки относятся к той, что сейчас вызывает, остальное к открытой.
            var fresh = calling != null && (open == null || reason == "BUSY");
            var answer = fresh ? calling : open;
            if (fresh) calling = null;
            else open = null;
            answer?.Invoke(new BuyResult((BuyStatus)Enum.Parse(typeof(BuyStatus), status, true), orderId, reason));
        }
#endif

#if UNITY_ANDROID && !UNITY_EDITOR
        sealed class Token : AndroidJavaProxy
        {
            public static volatile string Current;

            public Token() : base("online.xhub.sdk.PlayerToken") { }

            [Preserve]
            public string get() => Current;
        }

        sealed class Steps : AndroidJavaProxy
        {
            public Steps() : base("online.xhub.sdk.SheetEvents") { }

            [Preserve]
            public void onEvent(AndroidJavaObject e) => Hear(new SheetEvent(
                e.Get<string>("type"), e.Get<string>("productId"), e.Get<string>("attemptId"),
                e.Get<string>("orderId"), e.Get<string>("method"), e.Get<string>("screen"), e.Get<long>("at")));
        }

        sealed class Callback : AndroidJavaProxy
        {
            readonly Action<BuyResult> answer;

            public Callback(Action<BuyResult> answer) : base("online.xhub.sdk.Callback") => this.answer = answer;

            /// <summary>Главный поток Android, не Unity: здесь только читаем ответ.</summary>
            [Preserve]
            public void onResult(AndroidJavaObject result)
            {
                using (var status = result.Get<AndroidJavaObject>("status"))
                {
                    var known = (BuyStatus)Enum.Parse(typeof(BuyStatus), status.Call<string>("name"), true);
                    answer(new BuyResult(known, result.Get<string>("orderId"), result.Get<string>("reason")));
                }
            }
        }
#endif
    }
}
