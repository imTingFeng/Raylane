#if COMPONENT_TEST
using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace CoByte.Components
{
    // Compiled exclusively into the lab binaries. Exercise real .lnk creation in
    // an empty fixture while keeping HKCU and the user's shell folders untouched.
    internal static class TestShell
    {
        private static string Lab
        {
            get
            {
                var value = Environment.GetEnvironmentVariable("COBYTE_COMPONENT_LAB");
                if (string.IsNullOrEmpty(value) || !File.Exists(Path.Combine(value, ".component-lab")) ||
                    !Files.Contains(value, Installation.Home)) throw new InvalidOperationException("Missing isolated test profile.");
                return value;
            }
        }
        internal static string SetupLock => "CoByte.Components.Preview.Lab|" + Lab;
        internal static void StartupFault(string phase)
        {
            var marker = Path.Combine(Lab, "fail-" + phase + "-startup");
            if (!File.Exists(marker)) return;
            var code = File.ReadAllText(marker) == "clr" ? 0x80131506u : 0xc0000005u;
            File.Delete(marker);
            Environment.Exit(unchecked((int)code));
        }
        public static string Folder(Environment.SpecialFolder folder) => Path.Combine(Lab, "Shell", folder.ToString());
        [DllImport("advapi32.dll", EntryPoint = "RegLoadAppKeyW", CharSet = CharSet.Unicode)]
        private static extern int RegLoadAppKey(string file, out SafeRegistryHandle key, int access, int flags, int reserved);
        private static readonly Lazy<RegistryKey> privateHive = new Lazy<RegistryKey>(() =>
        {
            var file = Path.Combine(Lab, "registration.hiv");
            Files.NoLinks(file);
            const int readWrite = 0x2001f;
            int code = RegLoadAppKey(file, out var handle, readWrite, 0, 0);
            if (code != 0) throw new System.ComponentModel.Win32Exception(code);
            return RegistryKey.FromHandle(handle, RegistryView.Registry64);
        });
        internal static RegistryKey Registry => privateHive.Value;
        public static void BeforeWrite(string key, string name)
        {
            var failure = Path.Combine(Lab, "interrupt-registration");
            if (key == Registration.ProductKey && name == "DesktopShortcut" && File.Exists(failure))
            {
                File.Delete(failure);
                Environment.Exit(72);
            }
        }
        public static void Message(string text) => Files.Write(Path.Combine(Lab, "message"), text);
        public static void Transition(string action, string state) =>
            File.AppendAllText(Path.Combine(Lab, "maintenance.log"), DateTime.UtcNow.ToString("O") + " " + action + " " + state + "\n");
#if COMPONENT_SERVER
        public static void Ready() =>
            Files.Write(Path.Combine(Lab, "tray.pid"), System.Diagnostics.Process.GetCurrentProcess().Id.ToString());
        public static Decision Confirm(Status status)
        {
            var path = Path.Combine(Lab, "decision");
            File.WriteAllText(Path.Combine(Lab, "impact.json"), Files.Json(status));
            return File.Exists(path) ? (Decision)Enum.Parse(typeof(Decision), File.ReadAllText(path)) : Decision.Cancel;
        }
        public static bool Pair(Status status) => File.Exists(Path.Combine(Lab, "consent"));
#endif
    }
}
#endif
