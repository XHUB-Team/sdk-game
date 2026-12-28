using System;
using System.Collections.Generic;
using System.Threading;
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

    static void Main()
    {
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
#else
        That(answer == null, "ответ не раньше следующего кадра");
        frames.Next();
        That(answer.Status == BuyStatus.Failed && answer.Reason == "UNSUPPORTED_PLATFORM", "в редакторе честный отказ");
#endif
        That(answeredIn == main, "ответ в главном потоке");
    }
}
