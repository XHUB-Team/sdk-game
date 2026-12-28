# Обёртки движков зовут эти классы по имени через JNI.
-keep public class online.xhub.sdk.* { public *; }
-keepclassmembers class online.xhub.sdk.** { @android.webkit.JavascriptInterface <methods>; }
