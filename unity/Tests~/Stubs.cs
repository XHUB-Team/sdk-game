// Ровно столько Unity, сколько зовёт обёртка: чтобы скомпилировать и прогнать её без редактора.
using System;
using System.Collections.Generic;

namespace UnityEngine
{
    public static class Debug { public static void Log(object message) => Console.WriteLine(message); public static void LogException(Exception e) => Console.WriteLine(e.Message); }
    public class MonoBehaviour { }
    // Свой Display есть и в настоящем движке: игра подключает UnityEngine и XHub вместе, имена не должны сталкиваться.
    public sealed class Display { }
    [AttributeUsage(AttributeTargets.Field)] public sealed class SerializeField : Attribute { }
    public static class PlayerPrefs { public static string GetString(string key) => key; }

    /// <summary>Java-сторона теста: что вызвали и с чем.</summary>
    public static class Java
    {
        public static readonly List<(string Class, string Method, object[] Args)> Calls = new List<(string, string, object[])>();
    }

    public class AndroidJavaObject : IDisposable
    {
        public readonly string Class;
        public readonly object[] Args;
        public readonly Dictionary<string, object> Fields = new Dictionary<string, object>();
        public AndroidJavaObject(string javaClass, params object[] args) { Class = javaClass; Args = args; }
        public T Get<T>(string field) => (T)Fields[field];
        public T Call<T>(string method, params object[] args) => (T)Fields[method];
        public T GetStatic<T>(string field) => (T)(object)new AndroidJavaObject(field);
        public void CallStatic(string method, params object[] args) => Java.Calls.Add((Class, method, args));
        public void Dispose() { }
    }

    public class AndroidJavaClass : AndroidJavaObject { public AndroidJavaClass(string name) : base(name) { } }

    public class AndroidJavaProxy
    {
        public readonly string Interface;
        public AndroidJavaProxy(string javaInterface) { Interface = javaInterface; }
    }
}

namespace AOT
{
    [AttributeUsage(AttributeTargets.Method)]
    public sealed class MonoPInvokeCallbackAttribute : Attribute { public MonoPInvokeCallbackAttribute(Type type) { } }
}

namespace UnityEngine.Scripting { public sealed class PreserveAttribute : Attribute { } }

namespace UnityEngine.UI
{
    public sealed class Text { public string text; }
    public sealed class Button { public readonly Clicks onClick = new Clicks(); }
    public sealed class Clicks { public void AddListener(Action a) { } }
}
