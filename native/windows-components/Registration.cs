using System;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace CoByte.Components
{
    internal static class Registration
    {
        internal const string ProductKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CoByte.Components.Preview";
        internal const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        internal const string Uninstall = "Uninstall CoByte Preview.exe";
        private const string Prefix = Installation.DisplayName + " ";
        private const string DesktopName = Installation.DisplayName + ".lnk";
        private const string GroupName = Installation.DisplayName;

#if COMPONENT_TEST
        private static string Folder(Environment.SpecialFolder folder) => TestShell.Folder(folder);
        private static RegistryKey Hive => TestShell.Registry;
#else
        private static string Folder(Environment.SpecialFolder folder) => Environment.GetFolderPath(folder);
        private static RegistryKey Hive => Registry.CurrentUser;
#endif
        internal static string Read(string key, string name)
        {
            using (var current = Hive.OpenSubKey(key))
                return current?.GetValue(name) as string;
        }
        private static void Write(string key, string name, object value)
        {
#if COMPONENT_TEST
            TestShell.BeforeWrite(key, name);
#endif
            using (var current = Hive.CreateSubKey(key))
            {
                if (value == null) current.DeleteValue(name, false);
                else current.SetValue(name, value);
            }
        }
        private static void Forget() => Hive.DeleteSubKey(ProductKey, false);

        private static string Group => Path.Combine(Folder(Environment.SpecialFolder.Programs), GroupName);
        internal static string Registered => Read(ProductKey, "InstallLocation");

        private static bool Link(Installation app, string path, string args, bool enabled)
        {
            Files.NoLinks(path);
            if (!File.Exists(path) && !enabled) return false;
            string exe = Path.Combine(app.Root, Installation.Launcher);
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
            try
            {
                if (File.Exists(path))
                {
                    dynamic existing = shell.CreateShortcut(path);
                    bool owned = string.Equals((string)existing.TargetPath, exe, StringComparison.OrdinalIgnoreCase)
                        && (string)existing.Arguments == args;
                    Marshal.FinalReleaseComObject(existing);
                    if (!owned)
                    {
                        if (enabled) throw new IOException("An unrelated shortcut already exists. Choose another shortcut location.");
                        return false;
                    }
                    if (!enabled) File.Delete(path);
                    return !enabled;
                }
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                string temp = path + "." + Guid.NewGuid().ToString("N") + ".lnk";
                try
                {
                    dynamic shortcut = shell.CreateShortcut(temp);
                    shortcut.TargetPath = exe;
                    shortcut.WorkingDirectory = app.Root;
                    shortcut.Arguments = args;
                    shortcut.Description = Installation.DisplayName;
                    shortcut.Save();
                    Marshal.FinalReleaseComObject(shortcut);
                    File.Move(temp, path);
                    return true;
                }
                finally { if (File.Exists(temp)) File.Delete(temp); }
            }
            finally { Marshal.FinalReleaseComObject(shell); }
        }

        public static void SetStartup(Installation app, bool client, bool enabled)
        {
            var role = client ? "Client" : "Server";
            var name = Prefix + role;
            var command = Files.Quote(Path.Combine(app.Root, Installation.Launcher)) + (client ? " --client" : " --server");
            var existing = Read(RunKey, name);
            if (existing != null && !string.Equals(command, existing, StringComparison.OrdinalIgnoreCase))
            {
                if (enabled) throw new IOException("An unrelated sign-in entry uses the same name.");
                return;
            }
            if (enabled || existing != null) Write(RunKey, name, enabled ? command : null);
            var oldName = Installation.Product + " " + role;
            if (string.Equals(Read(RunKey, oldName), command, StringComparison.OrdinalIgnoreCase))
                Write(RunKey, oldName, null);
            if (Registered != null && Files.Same(app.Root, Registered))
                Write(ProductKey, client ? "ClientLogin" : "ServerLogin", enabled ? 1 : 0);
        }

        public static void Apply(Installation app, bool remove)
        {
            var location = Registered;
            if (location != null && !Files.Same(app.Root, location))
                throw new IOException("A different preview is already registered.");
            string id = Read(ProductKey, "InstallationId");
            if (id != null && id != app.id) throw new IOException("The installation identity changed.");
            if (!remove)
            {
                Write(ProductKey, "InstallationId", app.id);
                Write(ProductKey, "InstallLocation", app.Root);
                Write(ProductKey, "DisplayName", Installation.DisplayName);
                Write(ProductKey, "DisplayVersion", app.version);
                Write(ProductKey, "Publisher", "Raylane");
                Write(ProductKey, "DisplayIcon", app.Start);
                Write(ProductKey, "UninstallString", Files.Quote(Path.Combine(app.Root, Uninstall)));
                Write(ProductKey, "NoModify", 1);
                Write(ProductKey, "NoRepair", 1);
                Write(ProductKey, "ClientSelected", app.client != null ? 1 : 0);
                Write(ProductKey, "ServerSelected", app.server != null ? 1 : 0);
                Write(ProductKey, "DesktopShortcut", app.desktop ? 1 : 0);
            }
            Link(app, Path.Combine(Group, "Raylane.lnk"), "", !remove);
            Link(app, Path.Combine(Group, "Raylane Client.lnk"), "--client", !remove && app.client != null);
            Link(app, Path.Combine(Group, "Raylane Server.lnk"), "--server", !remove && app.server != null);
            Link(app, Path.Combine(Folder(Environment.SpecialFolder.DesktopDirectory), DesktopName), "", !remove && app.desktop);
            SetStartup(app, true, !remove && app.signInClient);
            SetStartup(app, false, !remove && app.signInServer);
            if (id == app.id)
            {
                var legacy = Path.Combine(Folder(Environment.SpecialFolder.Programs), "CoByte Preview");
                bool removed = Link(app, Path.Combine(legacy, "CoByte.lnk"), "", false);
                removed |= Link(app, Path.Combine(legacy, "CoByte Client.lnk"), "--client", false);
                removed |= Link(app, Path.Combine(legacy, "CoByte Server.lnk"), "--server", false);
                Link(app, Path.Combine(Folder(Environment.SpecialFolder.DesktopDirectory), "CoByte Preview.lnk"), "", false);
                if (removed && !Directory.EnumerateFileSystemEntries(legacy).Any()) Directory.Delete(legacy);
            }
            if (remove)
            {
                if (Directory.Exists(Group) && !Directory.EnumerateFileSystemEntries(Group).Any()) Directory.Delete(Group);
                if (id == app.id) Forget();
            }
        }
    }
}
