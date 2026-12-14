#if COMPONENT_TEST
using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

namespace CoByte.Components
{
    internal static class MaintenanceTests
    {
        private static void Check(bool condition, string reason)
        {
            if (!condition) throw new InvalidOperationException(reason);
        }

        public static int Main(string[] args)
        {
            var app = Installation.Load(args[0]);
            var stage = args[1];
            var file = app.ClientPath;
            var before = File.ReadAllText(Path.Combine(app.Root, Installation.Record));
            var links = Path.Combine(TestShell.Folder(Environment.SpecialFolder.Programs), "Raylane Preview");
            var shortcuts = Directory.GetFiles(links).OrderBy(path => path).Select(Files.Digest).ToArray();
            Check(Registration.Registered == app.Root && shortcuts.Length == 3, "Unexpected initial registration.");
            using (File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                try
                {
                    Maintenance.Apply(app.Root, stage, "1100010");
                    throw new InvalidOperationException("Expected a persistent file lock to block maintenance.");
                }
                catch (IOException error) when (error.Message.StartsWith("Close " + Path.GetFileName(file))) { }
            }
            Check(File.ReadAllText(Path.Combine(app.Root, Installation.Record)) == before, "Active record changed.");
            Check(Registration.Registered == app.Root && Registration.Read(Registration.ProductKey, "InstallationId") == app.id,
                "Registration changed.");
            Check(Directory.GetFiles(links).OrderBy(path => path).Select(Files.Digest).SequenceEqual(shortcuts), "Shortcut changed.");
            Check(!File.Exists(Path.Combine(app.Root, Installation.Journal)), "Rollback not complete.");
            Check(Directory.GetDirectories(Path.Combine(app.Root, "Client")).Length == 1, "Staged Client not removed.");

            // A Windows file scanner can hold a read handle briefly even after Client has exited.
            using (var handle = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                var release = Task.Delay(400).ContinueWith(_ => handle.Dispose());
                PayloadFiles.CheckUnlocked(file);
                Check(release.IsCompleted, "The probe ignored an outstanding file lock.");
            }
            Console.WriteLine("Persistent lock preserved the active installation. A transient lock recovered.");
            return 0;
        }
    }
}
#endif
