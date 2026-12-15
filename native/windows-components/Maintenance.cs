using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Windows.Forms;
using static CoByte.Components.UI;

[assembly: System.Reflection.AssemblyTitle("Raylane Setup")]

namespace CoByte.Components
{
    internal sealed class Transaction
    {
        public string token { get; set; } = Guid.NewGuid().ToString("N");
        public Installation previous { get; set; }
        public Installation next { get; set; }
        public bool committed { get; set; }
        public bool saved { get; set; }
        public string[] originals { get; set; } = Array.Empty<string>();
    }

    internal static class Maintenance
    {
        public const string Helper = @"Maintenance\ComponentSetup.exe";
        private static readonly string[] Common = { Installation.LauncherWorker, Installation.Launcher, Helper, Registration.Uninstall };
        private static string PathIn(string root, string relative)
        {
            string path = Path.Combine(root, relative);
            Files.NoLinks(path);
            return path;
        }

        public static string ValidateTarget(string path)
        {
            if (string.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path) || path.StartsWith("\\") ||
                path.IndexOf(':', 2) >= 0 || path.IndexOf('"') >= 0 ||
                path.Split('\\','/').Any(part => part.EndsWith(".") || part.EndsWith(" ")))
                throw new InvalidDataException("Choose an absolute local directory.");
            string root = Files.Canonical(path);
            if (root.Length < 4 || root.Length > 148 || File.Exists(root) || Files.Contains(Installation.Home, root) ||
                Files.Contains(root, Installation.Home) || Files.Same(Installation.Home, root))
                throw new InvalidDataException("Choose a shorter installation directory separate from the user profile data.");
            Files.NoLinks(root);
            string registered = Registration.Registered;
            if (registered != null && !Files.Same(registered, root))
                throw new InvalidDataException("Use the registered Preview directory to change components.");
            for (string parent = Path.GetDirectoryName(root); parent != null; parent = Path.GetDirectoryName(parent))
            {
                if (File.Exists(Path.Combine(parent, Installation.Record)) || File.Exists(Path.Combine(parent, Installation.Launcher)) ||
                    File.Exists(Path.Combine(parent, "CoByte Client.exe")) || File.Exists(Path.Combine(parent, "Raylane Client.exe")) ||
                    File.Exists(Path.Combine(parent, @"resources\app.asar")))
                    throw new InvalidDataException("Do not install inside another application.");
            }
            if (Directory.Exists(root) && Directory.EnumerateFileSystemEntries(root).Any() &&
                !File.Exists(Path.Combine(root, Installation.Journal)) &&
                (registered == null || !File.Exists(Path.Combine(root, Installation.Record))))
                throw new InvalidDataException("Choose an empty directory. Existing products and unrelated files are protected.");
            return root;
        }

        private static Payload Choose(Payload old, Payload offered, bool installed, bool replace)
        {
            if (!installed) return null;
            if (!replace && old != null) return old;
            if (offered == null) throw new InvalidDataException("Missing component payload.");
            offered.Validate();
            var payload = Files.Decode<Payload>(Files.Json(offered));
            payload.directory = offered.version + "-" + Guid.NewGuid().ToString("N").Substring(0, 16);
            return payload;
        }

        private static bool Changed(Payload before, Payload after) => before?.directory != after?.directory;

        private static void ReleaseOld(string root, Installation old, Installation keep)
        {
            if (old == null) return;
            if (Changed(old.client, keep?.client)) PayloadFiles.Remove(root, "Client", old.client);
            if (Changed(old.server, keep?.server) && old.server?.directory != keep?.previousServer?.directory)
                PayloadFiles.Remove(root, "Server", old.server);
            if (old.previousServer != null && old.previousServer.directory != keep?.previousServer?.directory &&
                old.previousServer.directory != keep?.server?.directory)
                PayloadFiles.Remove(root, "Server", old.previousServer);
        }

        private static void CopyCommon(string source, string root, string relative)
        {
            string from = Files.Required(source, relative);
            string target = PathIn(root, relative);
            if (File.Exists(target) && Files.Digest(from) == Files.Digest(target)) return;
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            File.Copy(from, target, true);
            if (Files.Digest(target) != Files.Digest(from)) throw new IOException("Could not verify " + relative);
        }

        private static string BackupDir(string root, Transaction tx) => PathIn(root, ".rollback-" + tx.token);
        // A directory selected in the wizard is untrusted. Never undo transactions
        // copied from another location or supplied by a different Windows user.
        private static byte[] Binding(string root) =>
            Files.Utf8.GetBytes(Installation.Product + "|" + Files.Canonical(root).ToUpperInvariant());
        private static void Save(string root, Transaction tx)
        {
            byte[] data = ProtectedData.Protect(Files.Utf8.GetBytes(Files.Json(tx)), Binding(root), DataProtectionScope.CurrentUser);
            Files.Write(PathIn(root, Installation.Journal), Files.Json(Convert.ToBase64String(data)));
        }
        private static Transaction ReadJournal(string root)
        {
            var journal = Files.Read<string>(PathIn(root, Installation.Journal));
            byte[] data = ProtectedData.Unprotect(Convert.FromBase64String(journal), Binding(root), DataProtectionScope.CurrentUser);
            return Files.Decode<Transaction>(Files.Utf8.GetString(data));
        }

        private static void Recover(string root, Transaction tx)
        {
            if (!Guid.TryParseExact(tx.token, "N", out _) || tx.previous == null && tx.next == null)
                throw new InvalidDataException("Invalid recovery record.");
            tx.previous?.Check(root);
            tx.next?.Check(root);
            if (tx.previous != null && tx.next != null && tx.previous.id != tx.next.id)
                throw new InvalidDataException("The installation identity changed during setup.");
            string backup = BackupDir(root, tx);
            if (!tx.committed && tx.saved)
            {
                foreach (var name in Common)
                {
                    if (tx.originals.Contains(name)) CopyCommon(backup, root, name);
                    else if (File.Exists(PathIn(root, name))) File.Delete(PathIn(root, name));
                }
                if (tx.previous == null)
                {
                    Registration.Apply(tx.next, true);
                    File.Delete(PathIn(root, Installation.Record));
                }
                else
                {
                    Files.Write(PathIn(root, Installation.Record), Files.Json(tx.previous));
                    Registration.Apply(tx.previous, false);
                }
                tx.saved = false;
                Save(root, tx);
            }
            ReleaseOld(root, tx.committed ? tx.previous : tx.next, tx.committed ? tx.next : tx.previous);
            if (Directory.Exists(backup))
            {
                foreach (var name in Common)
                {
                    var file = PathIn(backup, name);
                    if (File.Exists(file)) File.Delete(file);
                }
                PayloadFiles.RemoveEmpty(Path.Combine(backup, "Maintenance"));
                PayloadFiles.RemoveEmpty(backup);
            }
            PayloadFiles.RemoveEmpty(Path.Combine(root,"Maintenance"));
            File.Delete(PathIn(root, Installation.Journal));
            PayloadFiles.RemoveEmpty(root);
        }

        private static void Modify(string root, string stage, Installation previous, Installation next, bool clientOnly = false)
        {
            var tx = new Transaction { previous = previous, next = next };
            var changeClient = Changed(previous?.client, next?.client);
            var changeServer = Changed(previous?.server, next?.server);
            if (clientOnly && (changeServer || previous?.client == null || next?.client == null))
                throw new InvalidDataException("This update requires an installed Client and cannot change Server.");
            Save(root, tx);
            try
            {
                if (changeClient && next?.client != null) PayloadFiles.Install(stage, root, "Client", next.client);
                if (changeServer && next?.server != null) PayloadFiles.Install(stage, root, "Server", next.server);
                if (next?.client != null) next.client.Entry(root, "Client");
                if (next?.server != null) next.server.Entry(root, "Server");
                if (changeClient && previous?.client != null)
                {
                    var directory = previous.client.Resolve(root, "Client");
                    PayloadFiles.CheckUnlocked(Path.Combine(directory, "Raylane Client.exe"));
                    PayloadFiles.CheckUnlocked(Path.Combine(directory, "CoByte Client.exe"));
                }
                if (changeServer)
                {
                    if (next?.server != null) ServerCompatibility.Preflight(next, false);
                    PayloadFiles.StopServer(previous);
                    if (previous?.server != null && next?.server != null) ServerCompatibility.Preflight(next, true);
                }
                tx.originals = Common.Where(name => File.Exists(PathIn(root, name))).ToArray();
                foreach (var name in tx.originals) CopyCommon(root, BackupDir(root, tx), name);
                tx.saved = true;
                Save(root, tx);
                if (next == null)
                {
                    Registration.Apply(previous, true);
                    foreach (var name in tx.originals) File.Delete(PathIn(root, name));
                    File.Delete(PathIn(root, Installation.Record));
                }
                else
                {
                    if (!clientOnly) foreach (var name in Common) CopyCommon(stage, root, name);
                    Files.Write(PathIn(root, Installation.Record), Files.Json(next));
                    Registration.Apply(next, false);
                }
                tx.committed = true;
                Save(root, tx);
            }
            finally { Recover(root, ReadJournal(root)); }
        }

        public static void Apply(string target, string stage, string selection)
        {
            var root = ValidateTarget(target);
#if COMPONENT_TEST
            using (new Lease(TestShell.SetupLock))
#else
            using (new Lease("CoByte.Components.Preview.Setup"))
#endif
            using (new Lease(root))
            {
                // Recovery can write immediately. Client-only updates first validate the entire request.
                if (selection != "client-only") Files.CommitStartup();
                var journal = PathIn(root, Installation.Journal);
                if (File.Exists(journal))
                {
                    if (selection == "client-only") throw new InvalidDataException("Finish the pending component setup first.");
                    Recover(root, ReadJournal(root));
                }
                ValidateTarget(root);
                Installation previous = null;
                if (File.Exists(PathIn(root, Installation.Record)))
                {
                    previous = Installation.Load(root);
                    if (Registration.Read(Registration.ProductKey, "InstallationId") != previous.id)
                        throw new InvalidDataException("This folder does not match the registered Preview.");
                }
                if (stage == null && selection == "client-only") throw new InvalidDataException("Missing Client package.");
                if (stage == null)
                {
                    if (previous == null) throw new InvalidDataException("No component installation was found.");
                    Modify(root, null, previous, null);
                    return;
                }
                if (selection == "client-only")
                {
                    if (previous?.client == null) throw new InvalidDataException("Install Raylane Preview Client first.");
                    var offered = Files.Read<Payload>(Files.Required(stage, "client.json"));
                    var updated = Files.Decode<Installation>(Files.Json(previous));
                    updated.client = Choose(previous.client, offered, true, true);
                    updated.version = updated.client.version;
                    updated.Check(root);
                    Files.CommitStartup();
                    Modify(root, stage, previous, updated, true);
                    return;
                }
                // Seven booleans: Client, Server, desktop, sign-in C/S, replace C/S.
                if (selection.Length != 7 || selection.Any(c => c != '1' && c != '0') || selection.StartsWith("00"))
                    throw new InvalidDataException("Select Client, Server or both.");
                stage = Files.Canonical(stage);
                if (Files.Same(stage, root) || Files.Contains(stage, root) || Files.Contains(root, stage))
                    throw new InvalidDataException("Setup files must be separate from the destination.");
                var bundle = Files.Read<Bundle>(Files.Required(stage, "bundle.json"));
                if (bundle.schema != 1) throw new InvalidDataException("Unknown bundle schema.");
                Files.Check(stage, Installation.Launcher, bundle.launcher);
                Files.Check(stage, Installation.LauncherWorker, bundle.launcherWorker);
                Files.Check(stage, Helper, bundle.maintenance);
                Files.Required(stage, Registration.Uninstall);
                var next = new Installation {
                    schema = 1, id = previous?.id ?? Guid.NewGuid().ToString("N"), product = Installation.Product,
                    version = bundle.version, desktop = selection[2] == '1',
                    client = Choose(previous?.client, bundle.client, selection[0] == '1', selection[5] == '1'),
                    server = Choose(previous?.server, bundle.server, selection[1] == '1', selection[6] == '1'),
                    signInClient = selection[0] == '1' && selection[3] == '1',
                    signInServer = selection[1] == '1' && selection[4] == '1',
                };
                if (next.server != null && previous?.server != null)
                    next.previousServer = Changed(previous.server, next.server) ? previous.server : previous.previousServer;
                next.Check(root);
                Modify(root, stage, previous, next);
            }
        }

        [STAThread]
        public static int Main(string[] args)
        {
            try
            {
                if (args.Length == 4 && args[0] == "apply") Apply(args[1], args[2], args[3]);
                else if (args.Length == 2 && args[0] == "remove") Apply(args[1], null, null);
                else throw new InvalidOperationException("Run the Raylane Preview installer to change components.");
                return 0;
            }
            catch (OperationCanceledException) { return 2; }
            catch (Exception error)
            {
#if COMPONENT_TEST
                TestShell.Message(error.ToString());
#else
                Show(error.GetBaseException().Message, MessageBoxIcon.Warning);
#endif
                return 1;
            }
        }
    }
}
