using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

[assembly: System.Reflection.AssemblyProduct("Raylane Preview")]
[assembly: System.Reflection.AssemblyCompany("Raylane")]

namespace CoByte.Components
{
    internal static class Files
    {
        public static readonly Encoding Utf8 = new UTF8Encoding(false, true);
        public static void CommitStartup()
        {
            var name = Environment.GetEnvironmentVariable("RAYLANE_STARTUP_EVENT");
            if (string.IsNullOrEmpty(name)) return;
            Environment.SetEnvironmentVariable("RAYLANE_STARTUP_EVENT", null);
#if COMPONENT_TEST
            TestShell.StartupFault("before");
#endif
            using (var ready = EventWaitHandle.OpenExisting(name, System.Security.AccessControl.EventWaitHandleRights.Modify))
                if (!ready.Set()) throw new IOException("Cannot acknowledge Raylane startup.");
#if COMPONENT_TEST
            TestShell.StartupFault("after");
#endif
        }
        public static string Json(object value) => new JavaScriptSerializer().Serialize(value);
        public static T Decode<T>(string value) => new JavaScriptSerializer().Deserialize<T>(value);
        public static T Read<T>(string path)
        {
            // An atomic replacement must not fail because the tray is reading the previous generation.
            for (var attempt = 0; ; attempt++)
            {
                try
                {
                    NoLinks(path);
                    using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
                    using (var reader = new StreamReader(stream, Utf8))
                    {
                        if (stream.Length > 65536) throw new InvalidDataException("Unexpected record size.");
                        return Decode<T>(reader.ReadToEnd());
                    }
                }
                catch (IOException error) when (attempt < 4 &&
                    (error is FileNotFoundException || (error.HResult & 65535) == 32))
                {
                    Thread.Sleep(20 * (attempt + 1));
                }
            }
        }

        public static void Write(string path, string value)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            NoLinks(path);
            string temp = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    byte[] data = Utf8.GetBytes(value);
                    stream.Write(data, 0, data.Length);
                    stream.Flush(true);
                }
                for (int retry = 0; ; retry++)
                {
                    try
                    {
                        if (File.Exists(path)) File.Replace(temp, path, null);
                        else File.Move(temp, path);
                        break;
                    }
                    catch (IOException error) when (retry < 5 && (error.HResult & 65535) == 32)
                    {
                        Thread.Sleep(30 * (retry + 1));
                    }
                }
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }

        public static string Hex(byte[] bytes) => BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
        public static string Digest(byte[] data)
        {
            using (var sha = SHA256.Create()) return Hex(sha.ComputeHash(data));
        }
        public static string Digest(string path)
        {
            using (var sha = SHA256.Create())
            using (var stream = File.OpenRead(path)) return Hex(sha.ComputeHash(stream));
        }
        public static string Name(string path)
        {
            var user = WindowsIdentity.GetCurrent().User.Value;
            return "CoByte-Components-" + Digest(Utf8.GetBytes(user + "|" + path.ToUpperInvariant()));
        }

        public static string Canonical(string path) =>
            Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
        public static bool Same(string a, string b) =>
            string.Equals(Canonical(a), Canonical(b), StringComparison.OrdinalIgnoreCase);
        public static bool Contains(string root, string child) =>
            Canonical(child).StartsWith(Canonical(root) + "\\", StringComparison.OrdinalIgnoreCase);
        public static void NoLinks(string path)
        {
            for (string item = Path.GetFullPath(path); item != null; item = Path.GetDirectoryName(item))
                if ((Directory.Exists(item) || File.Exists(item)) &&
                    (File.GetAttributes(item) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("Choose a directory without junctions or symbolic links.");
        }
        public static string Required(string parent, string relative)
        {
            string target = Path.Combine(parent, relative);
            if (!Contains(parent, target) || !File.Exists(target))
                throw new InvalidDataException("File missing. Run setup to repair " + relative + ".");
            NoLinks(target);
            return target;
        }
        public static string Check(string root, string file, string digest)
        {
            string path = Files.Required(root, file);
            if (Files.Digest(path) != digest) throw new InvalidDataException("Damaged package file: " + file);
            return path;
        }

        public static Dictionary<string,string> Index(string directory, string digest)
        {
            var index = Check(directory, "files.sha256", digest);
            var entries = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            foreach (var line in File.ReadLines(index, Files.Utf8))
            {
                if (!Regex.IsMatch(line, @"^[0-9a-f]{64}  .+\z"))
                    throw new InvalidDataException("Invalid component file index.");
                string relative = line.Substring(66);
                if (relative.Contains("\\") || relative.Split('/').Any(part =>
                    part.Length == 0 || part == "." || part == ".." || part.EndsWith(".") ||
                    part.EndsWith(" ") || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) ||
                    !Files.Contains(directory, Path.Combine(directory, relative)))
                    throw new InvalidDataException("Unsafe component file path.");
                entries.Add(relative, line.Substring(0,64));
            }
            if (entries.Count == 0 || entries.ContainsKey("files.sha256"))
                throw new InvalidDataException("Invalid component file index.");
            return entries;
        }

        public static string Quote(string value)
        {
            if (value.Contains("\"") || value.EndsWith("\\")) throw new InvalidDataException("Invalid path.");
            return "\"" + value + "\"";
        }
        public static ProcessStartInfo StartInfo(string file, string arguments) =>
            new ProcessStartInfo(file, arguments)
            {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetDirectoryName(file)
            };
    }

    // Serialize operations on one installation. A crashed owner leaves the recovery journal in place.
    internal sealed class Lease : IDisposable
    {
        private readonly Mutex mutex;
        public Lease(string name, int timeout = 8000)
        {
            mutex = new Mutex(false, Files.Name(name));
            try
            {
                if (!mutex.WaitOne(timeout))
                    throw new IOException("Raylane is busy. Finish the other operation and try again.");
            }
            catch (AbandonedMutexException) { }
        }
        public void Dispose() { mutex.ReleaseMutex(); mutex.Dispose(); }
    }

    internal sealed class Payload
    {
        public string version { get; set; }
        public string directory { get; set; }
        public int protocol { get; set; }
        public int control { get; set; }
        public string digest { get; set; }

        public void Validate()
        {
            if (!Regex.IsMatch(version ?? "", @"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\z") ||
                version.Length > 62 || !Regex.IsMatch(digest ?? "", @"^[0-9a-f]{64}\z") ||
                !Regex.IsMatch(directory ?? "", "^" + Regex.Escape(version) + @"-[a-f0-9]{16}\z") ||
                control != 1 || protocol != Installation.Protocol)
                throw new InvalidDataException("Invalid or incompatible component. Use compatible Client and Server builds.");
        }
        public string Resolve(string root, string role)
        {
            Validate();
            var path = Path.Combine(root, role, directory);
            Files.NoLinks(path);
            return path;
        }
        public string Entry(string root, string role)
        {
            var path = Resolve(root, role);
            var entries = Files.Index(path, digest);
            var entry = "CoByteServer.exe";
            if (role == "Client")
            {
                // A Server-only repair may retain the previous preview's Client.
                bool current = entries.ContainsKey("Raylane Client.exe");
                if (current == entries.ContainsKey("CoByte Client.exe"))
                    throw new InvalidDataException("Expected one Client executable in the file index.");
                entry = current ? "Raylane Client.exe" : "CoByte Client.exe";
            }
            if (!entries.ContainsKey(entry)) throw new InvalidDataException("Missing entry in the file index.");
            var executable = Files.Check(path, entry, entries[entry]);
            if (role == "Server")
            {
                if (entries.TryGetValue(Installation.ManagerWorker, out var hash))
                    Files.Check(path, Installation.ManagerWorker, hash);
                Files.Required(path, @"runtime\node.exe");
                Files.Required(path, @"server\bin.mjs");
            }
            else Files.Check(path, "resources/app.asar", entries["resources/app.asar"]);
            return executable;
        }
    }

    internal sealed class Installation
    {
        public const int Protocol = 2;
        public const string Record = "components.json";
        public const string Journal = ".components-transaction.json";
        // Preserve the product identifier used in installed records and protected recovery journals.
        public const string Product = "CoByte Components Preview";
        public const string DisplayName = "Raylane Preview";
        public const string Launcher = "CoByte.exe";
        public const string LauncherWorker = "Raylane.Launcher.exe";
        public const string ManagerWorker = "Raylane.Server.exe";
        public int schema { get; set; }
        public string product { get; set; }
        public string id { get; set; }
        public Payload client { get; set; }
        public Payload server { get; set; }
        public Payload previousServer { get; set; }
        public bool desktop { get; set; }
        public bool signInClient { get; set; }
        public bool signInServer { get; set; }
        public string version { get; set; }
        [ScriptIgnore] public string Root { get; set; }
        [ScriptIgnore] public string State => Path.Combine(Home, "components", id);
        [ScriptIgnore] public string ServerHome => Path.Combine(Home, "server");
        [ScriptIgnore] public string PrefPath => Path.Combine(State, "preferences.json");
        [ScriptIgnore] public string Manager => server.Entry(Root, "Server");
        [ScriptIgnore] public string ClientPath => client.Entry(Root, "Client");
        [ScriptIgnore] public string Start => Files.Required(Root, Launcher);

        public static string Home => Files.Canonical(Environment.GetEnvironmentVariable("COBYTE_HOME") ??
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".cobyte"));

        public void Check(string root)
        {
            if (schema != 1 || product != Product || !Guid.TryParseExact(id, "N", out _) ||
                (client == null && server == null) || (client == null && signInClient) ||
                (server == null && signInServer) ||
                !Regex.IsMatch(version ?? "", @"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\z"))
                throw new InvalidDataException("Invalid installation record. Run setup to repair it.");
            client?.Validate();
            server?.Validate();
            previousServer?.Validate();
            if (previousServer != null && (server == null || server.directory == previousServer.directory))
                throw new InvalidDataException("Invalid recovery component.");
            Root = Files.Canonical(root);
        }

        public static Installation Load(string root, bool recovering = false)
        {
            if (!recovering && File.Exists(Path.Combine(root, Journal)))
                throw new InvalidDataException("Setup did not finish. Run setup again to recover the previous selection.");
            var value = Files.Read<Installation>(Path.Combine(root, Record));
            value.Check(root);
            return value;
        }

        public UserOptions Options()
        {
            var options = File.Exists(PrefPath) ? Files.Read<UserOptions>(PrefPath) : new UserOptions();
            if (options.launch != "both" && options.launch != "ask" && options.launch != "client")
                throw new InvalidDataException("Unknown start preference.");
            return options;
        }
    }

    internal sealed class UserOptions
    {
        public string launch { get; set; } = "both";
        public bool stopOnQuit { get; set; }
    }
}
