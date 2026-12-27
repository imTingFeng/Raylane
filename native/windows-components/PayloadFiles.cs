using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace Raylane.Components
{
    internal sealed class Bundle
    {
        public int schema { get; set; }
        public string version { get; set; }
        public string launcher { get; set; }
        public string launcherWorker { get; set; }
        public string maintenance { get; set; }
        public Payload client { get; set; }
        public Payload server { get; set; }
    }

    internal static class PayloadFiles
    {
        public static void Install(string stage, string root, string role, Payload payload)
        {
            if (payload == null) return;
            var source = Path.Combine(stage, role);
            var target = payload.Resolve(root, role);
            var entries = Files.Index(source, payload.digest);
            if (Directory.Exists(target)) throw new IOException("The staged version is already in use.");
            Directory.CreateDirectory(target);
            File.Copy(Path.Combine(source, "files.sha256"), Path.Combine(target, "files.sha256"));
            foreach (var entry in entries)
            {
                var path = Path.Combine(target, entry.Key);
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.Copy(Files.Required(source, entry.Key), path);
                Files.Check(target, entry.Key, entry.Value);
            }
            payload.Entry(root, role);
        }

        public static void Remove(string root, string role, Payload payload)
        {
            if (payload == null) return;
            var directory = payload.Resolve(root, role);
            if (!Directory.Exists(directory)) return;
            var index = Path.Combine(directory, "files.sha256");
            if (File.Exists(index) && Files.Digest(index) == payload.digest)
            {
                var folders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var name in Files.Index(directory, payload.digest).Keys)
                {
                    var path = Path.Combine(directory, name);
                    Files.NoLinks(path);
                    if (File.Exists(path)) File.Delete(path);
                    var parent = Path.GetDirectoryName(path);
                    while (Files.Contains(directory, parent))
                    {
                        folders.Add(parent);
                        parent = Path.GetDirectoryName(parent);
                    }
                }
                foreach (var folder in folders.OrderByDescending(item => item.Length)) RemoveEmpty(folder);
                File.Delete(index);
            }
            RemoveEmpty(directory);
            RemoveEmpty(Path.GetDirectoryName(directory));
        }

        public static void RemoveEmpty(string path)
        {
            Files.NoLinks(path);
            if (Directory.Exists(path) && !Directory.EnumerateFileSystemEntries(path).Any()) Directory.Delete(path);
        }

        private sealed class Transition
        {
            public string state { get; set; }
            public string reason { get; set; }
        }

        private static string Request(string manager, string action)
        {
            var transition = Files.Decode<Transition>(
                ServerCompatibility.Call(manager, "--control " + action, action == "status" ? 15000 : 185000));
#if COMPONENT_TEST
            TestShell.Transition(action, transition.state);
#endif
            if (transition.state == "failed" || transition.state == "external" || transition.state == "unknown")
                throw new IOException(transition.reason ?? "Cannot verify Server identity or activity. Check its log and retry.");
            return transition.state;
        }

        public static void StopServer(Installation previous)
        {
            if (previous?.server == null) return;
            var path = previous.server.Resolve(previous.Root, "Server");
            var manager = Path.Combine(path, "RaylaneServer.exe");
            var runtime = Path.Combine(previous.ServerHome, @"userdata\server-runtime.json");
            try { manager = previous.Manager; }
            catch (Exception error) when (error is InvalidDataException || error is KeyNotFoundException)
            {
                if (File.Exists(runtime)) throw new IOException("Cannot verify the running Server. Stop it from its own tray before repair.");
                CheckUnlocked(manager);
                return;
            }
            var status = Request(manager, "maintain");
            var deadline = Stopwatch.StartNew();
            while (status == "waiting" || status == "stopping")
            {
                if (deadline.Elapsed.TotalMinutes > 15) throw new IOException("Update paused. Review pending work and cancel the wait in the tray.");
                Thread.Sleep(800);
                status = Request(manager, "status");
            }
            if (status != "exiting" && status != "stopped")
                throw new IOException("Server was not stopped. Finish or cancel active work and retry.");
            deadline.Restart();
            while (true)
            {
                try
                {
                    if (File.Exists(runtime)) throw new IOException("Server still owns the data directory.");
                    CheckUnlocked(manager);
                    return;
                }
                catch (IOException) when (deadline.Elapsed.TotalSeconds < 8) { Thread.Sleep(160); }
            }
        }

        public static void CheckUnlocked(string path)
        {
            Files.NoLinks(path);
            // Chromium helpers and file scanners can release a mapped executable shortly after exit.
            var deadline = Stopwatch.StartNew();
#if COMPONENT_TEST
            int retries = 0;
#endif
            while (File.Exists(path))
            {
                try
                {
                    using (File.Open(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
                    return;
                }
                catch (IOException error) when ((error.HResult & 65535) == 32)
                {
                    if (deadline.Elapsed.TotalSeconds >= 12)
                    {
#if COMPONENT_TEST
                        if (Environment.GetEnvironmentVariable("RAYLANE_COMPONENT_LAB_RETRY") != "1" || retries++ >= 2)
                            throw new IOException("Close " + Path.GetFileName(path) + " before changing this component.");
#else
                        var message = UI.T("Windows is still using this file. Close the app or wait for the file to be released, then retry.");
                        if (MessageBox.Show(message + "\n\n" + Path.GetFileName(path), Installation.DisplayName,
                            MessageBoxButtons.RetryCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Retry)
                            throw new OperationCanceledException();
#endif
                        deadline.Restart();
                    }
                    Thread.Sleep(180);
                }
            }
        }
    }
}
