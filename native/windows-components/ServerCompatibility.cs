using System;
using System.Diagnostics;
using System.IO;

namespace Raylane.Components
{
    internal static class ServerCompatibility
    {
        public static string Call(string file, string arguments, int timeout)
        {
            var info = Files.StartInfo(file, arguments);
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Files.Utf8;
            foreach (var name in new[] { "NODE_OPTIONS", "NODE_PATH", "ELECTRON_RUN_AS_NODE", "RAYLANE_COMPONENT_MANAGER" })
                info.EnvironmentVariables.Remove(name);
            using (var child = Process.Start(info))
            {
                var output = child.StandardOutput.ReadToEndAsync();
                child.BeginErrorReadLine();
                if (!child.WaitForExit(timeout)) throw new TimeoutException("Verification timed out. The installation was not switched.");
                if (child.ExitCode != 0 || !output.Wait(2000)) throw new IOException("Component did not complete verification.");
                return output.Result;
            }
        }

        private sealed class Compatibility
        {
            public string version { get; set; }
            public string status { get; set; }
            public int launcherProtocol { get; set; }
        }

        public static void Preflight(Installation app, bool backup)
        {
            if (app.server == null) return;
            var directory = app.server.Resolve(app.Root, "Server");
            var database = Path.Combine(app.ServerHome, @"userdata\statev2.sqlite");
            Files.NoLinks(database);
            var entries = Files.Index(directory, app.server.digest);
            var node = Files.Check(directory, "runtime/node.exe", entries["runtime/node.exe"]);
            var script = Files.Check(directory, "server/bin.mjs", entries["server/bin.mjs"]);
            string output = Call(node, Files.Quote(script) + " __service-preflight --database-path " +
                Files.Quote(database) + " --launcher-protocol 4", 90000);
            var result = Files.Decode<Compatibility>(output);
            if (result.status != "ready" || result.launcherProtocol != 4 || result.version != app.server.version)
                throw new IOException("Server cannot read this migration history. Keep the previous version or restore its matching backup.");
            if (backup && File.Exists(database))
            {
                var archive = Path.Combine(app.State, "backups", Guid.NewGuid().ToString("N"));
                Files.NoLinks(archive);
                Directory.CreateDirectory(archive);
                var destination = Path.Combine(archive, "statev2.sqlite");
                const string snapshot = "const {DatabaseSync,backup}=require('node:sqlite');" +
                    "const db=new DatabaseSync(process.argv[1],{readOnly:true});" +
                    "backup(db,process.argv[2]).then(()=>db.close()).catch(()=>process.exitCode=1)";
                Call(node, "-e " + Files.Quote(snapshot) + " " + Files.Quote(database) + " " + Files.Quote(destination), 180000);
                if (!File.Exists(destination)) throw new IOException("Could not create a matching database backup.");
                Files.Write(Path.Combine(archive, "previous.json"), File.ReadAllText(Path.Combine(app.Root, Installation.Record)));
            }
        }
    }
}
