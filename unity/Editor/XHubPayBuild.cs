using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.Callbacks;
using UnityEditor.iOS.Xcode;

namespace XHub
{
    sealed class XHubPayBuild : IPreprocessBuildWithReport
    {
        const string ReturnScheme = "xhub-game";

        public int callbackOrder => 0;

        public void OnPreprocessBuild(BuildReport report)
        {
            if (report.summary.platform != BuildTarget.iOS) return;
            var minimum = PlayerSettings.iOS.targetOSVersionString;
            if (!Version.TryParse(minimum.Contains(".") ? minimum : minimum + ".0", out var version) || version < new Version(16, 4))
                throw new BuildFailedException($"X-Hub Pay needs iOS 16.4 or higher, the project has '{minimum}': Player Settings, iOS, Target minimum iOS Version");
        }

        [PostProcessBuild]
        static void AddReturnScheme(BuildTarget target, string project)
        {
            if (target != BuildTarget.iOS) return;
            var file = Path.Combine(project, "Info.plist");
            var plist = new PlistDocument();
            plist.ReadFromFile(file);
            var types = plist.root.values.TryGetValue("CFBundleURLTypes", out var found) ? found.AsArray() : plist.root.CreateArray("CFBundleURLTypes");
            if (types.values.Any(HasReturnScheme)) return;
            var type = types.AddDict();
            type.SetString("CFBundleURLName", "online.xhub.sdk");
            type.CreateArray("CFBundleURLSchemes").AddString(ReturnScheme);
            plist.WriteToFile(file);
        }

        static bool HasReturnScheme(PlistElement type) =>
            type.AsDict().values.TryGetValue("CFBundleURLSchemes", out var schemes) && schemes.AsArray().values.Any(one => one.AsString() == ReturnScheme);
    }
}
