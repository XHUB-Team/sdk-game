using System;
using System.Collections.Generic;
using System.Threading;
#if UNITY_IOS && !UNITY_EDITOR
using System.Runtime.InteropServices;
#endif
using UnityEngine;
using XHub;

static class Check
{
    /// <summary>Очередь главного потока, как UnitySynchronizationContext: выполняется в следующем кадре.</summary>
    sealed class Frames : SynchronizationContext
    {
        readonly Queue<Action> queue = new Queue<Action>();
        public override void Post(SendOrPostCallback d, object state) { lock (queue) queue.Enqueue(() => d(state)); }
        public void Next() { while (queue.Count > 0) queue.Dequeue()(); }
    }

    static void That(bool ok, string what)
    {
        Console.WriteLine($"{(ok ? "ok" : "FAIL")}  {what}");
        if (!ok) Environment.ExitCode = 1;
    }

#if UNITY_IOS && !UNITY_EDITOR
    [DllImport("__Internal")]
    static extern IntPtr xhub_test_called();

    [DllImport("__Internal")]
    static extern void xhub_test_answer(string status, string orderId, string reason);

    [DllImport("__Internal")]
    static extern void xhub_test_lose_sheet();

    [DllImport("__Internal")]
    static extern int xhub_test_hears();

    [DllImport("__Internal")]
    static extern void xhub_test_step(string type, string productId, string attemptId, string orderId, string method, string screen, long at);

    static bool Hears() => xhub_test_hears() != 0;
    static void Native(string type, string orderId, string method, string screen, long at) =>
        xhub_test_step(type, "Самоцветы", "attempt-1", orderId, method, screen, at);

    static string Called() => Marshal.PtrToStringAnsi(xhub_test_called());
#endif

#if UNITY_ANDROID && !UNITY_EDITOR
    static bool Hears() => Java.Calls.Exists(call => call.Method == "onEvent");
    static void Native(string type, string orderId, string method, string screen, long at)
    {
        var e = new AndroidJavaObject("SheetEvent");
        e.Fields["type"] = type;
        e.Fields["productId"] = "Самоцветы";
        e.Fields["attemptId"] = "attempt-1";
        e.Fields["orderId"] = orderId;
        e.Fields["method"] = method;
        e.Fields["screen"] = screen;
        e.Fields["at"] = at;
        var proxy = Java.Calls.FindLast(call => call.Method == "onEvent").Args[0];
        var android = new Thread(() => proxy.GetType().GetMethod("onEvent").Invoke(proxy, new object[] { e }));
        android.Start();
        android.Join();
    }
#endif

#if (UNITY_ANDROID || UNITY_IOS) && !UNITY_EDITOR
    static void Steps(Frames frames, int main, Action<string> answerPurchase, Func<BuyResult> purchase)
    {
        That(!Hears(), "без OnEvent библиотека слушателя не получает");
        XHubPay.OnEvent(null);
        That(!Hears(), "снять то, чего не было, можно");

        var heard = new List<SheetEvent>();
        var thread = 0;
        XHubPay.OnEvent(_ => That(false, "прежний слушатель больше не зовётся"));
        XHubPay.OnEvent(e => { heard.Add(e); thread = Thread.CurrentThread.ManagedThreadId; });
#if UNITY_ANDROID
        var (cls, _, args) = Java.Calls.FindLast(call => call.Method == "onEvent");
        That(cls == "online.xhub.sdk.XHubPay" && ((AndroidJavaProxy)args[0]).Interface == "online.xhub.sdk.SheetEvents", "слушатель отдан как SheetEvents");
#endif
        Native("sheet_opened", null, null, null, 1797980000000);
        Native("order_shown", "ord_1", null, null, 1797980000001);
        Native("method_chosen", "ord_1", "card", null, 1797980000002);
        Native("pay_started", "ord_1", "card", null, 1797980000003);
        Native("link_opened", "ord_1", "card", null, 1797980000004);
        Native("returned", "ord_1", null, null, 1797980000005);
        Native("paid", "ord_1", null, null, 1797980000006);
        Native("closed", "ord_1", null, "success", 1797980000007);
        That(heard.Count == 0, "шаги ждут следующего кадра Unity");
        frames.Next();
        That(string.Join(" ", heard.ConvertAll(e => e.Type)) == "sheet_opened order_shown method_chosen pay_started link_opened returned paid closed", "все восемь шагов по порядку");
        That(thread == main, "шаги в главном потоке");
        That(heard.TrueForAll(e => e.ProductId == "Самоцветы" && e.AttemptId == "attempt-1") && heard[3].At == 1797980000003, "товар, попытка и момент шага дошли");
        That(heard[0].OrderId == null && heard[0].Method == null && heard[0].Screen == null, "чего у шага нет, то null");
        That(heard[4].OrderId == "ord_1" && heard[4].Method == "card" && heard[7].Screen == "success", "заказ, способ и экран дошли");

        var after = 0;
        XHubPay.OnEvent(e =>
        {
            after++;
            if (e.Type == "sheet_opened") throw new InvalidOperationException("ошибка игры");
        });
        Native("sheet_opened", null, null, null, 1);
        Native("order_shown", "ord_1", null, null, 2);
        answerPurchase("PENDING");
        frames.Next();
        That(after == 2, "после исключения игры следующий шаг приходит");
        That(purchase() != null && purchase().Status == BuyStatus.Pending, "и покупка отвечает");

        Native("closed", null, null, "pick", 3);
        XHubPay.OnEvent(null);
        Native("closed", null, null, "pick", 4);
        frames.Next();
        That(after == 2, "после null шаги не приходят");
    }
#endif

    static void Main()
    {
#if UNITY_IOS && !UNITY_EDITOR
        // Вместо Swift отвечает Stub.c, собранный в библиотеку: путь к ней в XHUB_STUB.
        var stub = NativeLibrary.Load(Environment.GetEnvironmentVariable("XHUB_STUB"));
        NativeLibrary.SetDllImportResolver(typeof(XHubPay).Assembly, (name, assembly, path) => name == "__Internal" ? stub : IntPtr.Zero);
#endif
        var frames = new Frames();
        SynchronizationContext.SetSynchronizationContext(frames);
        int main = Thread.CurrentThread.ManagedThreadId, answeredIn = 0;
        BuyResult answer = null;
        void Done(BuyResult r) { answer = r; answeredIn = Thread.CurrentThread.ManagedThreadId; }

        XHubPay.Buy("gems", new ProductDisplay("t", "d"), Done);
        frames.Next();
        That(answer.Status == BuyStatus.Failed && answer.Reason == "NOT_CONFIGURED", "покупка до Configure отвечает NOT_CONFIGURED");

        answer = null;
        var pass = "pass-1";
        XHubPay.Configure("https://game.example.com/api", () => pass);
        pass = "pass-2";
        XHubPay.Buy("gems", new ProductDisplay("Самоцветы", "Мешочек", "https://game.example.com/gems.png"), Done);
#if UNITY_ANDROID && !UNITY_EDITOR
        That(Java.Calls.Count == 2, "два вызова Java: configure и buy");
        var token = Java.Calls[0].Args[1];
        That(((AndroidJavaProxy)token).Interface == "online.xhub.sdk.PlayerToken", "пропуск отдан как PlayerToken");
        That((string)token.GetType().GetMethod("get").Invoke(token, null) == "pass-2", "пропуск взят в момент покупки");
        var (cls, method, args) = Java.Calls[1];
        That(cls == "online.xhub.sdk.XHubPay" && method == "buy" && args.Length == 4 && (string)args[1] == "gems", "buy(activity, productId, display, callback)");
        That((string)((AndroidJavaObject)args[2]).Args[2] == "https://game.example.com/gems.png", "картинка товара доходит до панели");
        XHubPay.Buy("gems", new ProductDisplay("t", "d"), Done);
        That((string)((AndroidJavaObject)Java.Calls[2].Args[2]).Args[2] == "", "без картинки уходит пустая строка, не null");

        var status = new AndroidJavaObject("Status");
        status.Fields["name"] = "PENDING";
        var result = new AndroidJavaObject("Result");
        result.Fields["status"] = status;
        result.Fields["orderId"] = "ord_1";
        result.Fields["reason"] = null;
        var android = new Thread(() => args[3].GetType().GetMethod("onResult").Invoke(args[3], new object[] { result }));
        android.Start();
        android.Join();
        That(answer == null, "в потоке Android игра ответ не получает");
        frames.Next();
        That(answer.Status == BuyStatus.Pending && answer.OrderId == "ord_1" && answer.Reason == null, "ответ разобран");

        answer = null;
        XHubPay.Buy("gems", new ProductDisplay("t", "d"), Done);
        var open = Java.Calls[3].Args[3];
        Steps(frames, main, _ => open.GetType().GetMethod("onResult").Invoke(open, new object[] { result }), () => answer);
#elif UNITY_IOS && !UNITY_EDITOR
        That(Called() == "buy gems|Самоцветы|Мешочек|https://game.example.com/gems.png|pass-2", "поля и пропуск момента покупки доходят до Swift");
        BuyResult second = null;
        XHubPay.Buy("gems", new ProductDisplay("t", null), r => second = r);
        That(Called() == "buy gems|t|||pass-2", "без описания и картинки уходят пустые строки");
        frames.Next();
        That(second.Status == BuyStatus.Failed && second.Reason == "BUSY" && answer == null, "вторая покупка получает BUSY, первая ждёт");
        xhub_test_answer("PENDING", "ord_1", null);
        That(answer == null, "ответ не раньше следующего кадра");
        frames.Next();
        That(answer.Status == BuyStatus.Pending && answer.OrderId == "ord_1" && answer.Reason == null, "ответ разобран");

        // Панель убрали вместе с экраном игры: прежняя покупка отвечает прямо из следующего вызова.
        BuyResult lost = null, next = null;
        XHubPay.Buy("gems", new ProductDisplay("t", "d"), r => lost = r);
        xhub_test_lose_sheet();
        XHubPay.Buy("gems", new ProductDisplay("t", "d"), r => next = r);
        frames.Next();
        That(lost.Status == BuyStatus.Closed && next == null, "ответ убранной панели достаётся прежней покупке");
        xhub_test_answer("PAID", "ord_3", null);
        frames.Next();
        That(next.Status == BuyStatus.Paid && next.OrderId == "ord_3", "новая покупка получает свой ответ");
        XHubPay.Buy("gems", new ProductDisplay("t", "d"), Done);
        xhub_test_answer("FAILED", null, "NO_WINDOW");
        frames.Next();
        That(answer.Status == BuyStatus.Failed && answer.Reason == "NO_WINDOW", "после ответа можно покупать снова");

        answer = null;
        XHubPay.Buy("gems", new ProductDisplay("t", "d"), Done);
        Steps(frames, main, text => xhub_test_answer(text, "ord_4", null), () => answer);
#else
        That(answer == null, "ответ не раньше следующего кадра");
        frames.Next();
        That(answer.Status == BuyStatus.Failed && answer.Reason == "UNSUPPORTED_PLATFORM", "в редакторе честный отказ");
        XHubPay.OnEvent(_ => { });
        XHubPay.OnEvent(null);
#endif
        That(answeredIn == main, "ответ в главном потоке");
    }
}
