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

    static string Called() => Marshal.PtrToStringAnsi(xhub_test_called());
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
#else
        That(answer == null, "ответ не раньше следующего кадра");
        frames.Next();
        That(answer.Status == BuyStatus.Failed && answer.Reason == "UNSUPPORTED_PLATFORM", "в редакторе честный отказ");
#endif
        That(answeredIn == main, "ответ в главном потоке");
    }
}
