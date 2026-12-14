#if COMPONENT_TEST
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Windows.Forms;

namespace CoByte.Components
{
    internal static class ComponentTests
    {
        static void Check(bool condition, string reason)
        {
            if (!condition) throw new InvalidOperationException(reason);
        }
        static void Reject(Action action)
        {
            try { action(); }
            catch (Exception error) when (error is InvalidOperationException || error is ArgumentException || error is InvalidDataException) { return; }
            throw new InvalidOperationException("Expected the request to be refused.");
        }

        private static void Plan(Installation app, string entry)
        {
            using (var product = TestShell.Registry.OpenSubKey(Registration.ProductKey))
            {
                Check(product != null && Files.Same((string)product.GetValue("InstallLocation"), app.Root),
                    "Wrong installation location.");
                Check((int)product.GetValue("ClientSelected") == (app.client == null ? 0 : 1) &&
                    (int)product.GetValue("ServerSelected") == (app.server == null ? 0 : 1),
                    "The wizard would read the wrong selection.");
                Check((int)product.GetValue("ClientLogin") == (app.signInClient ? 1 : 0) &&
                    (int)product.GetValue("ServerLogin") == (app.signInServer ? 1 : 0),
                    "The wizard would read the wrong sign-in settings.");
            }
            foreach (var key in new[] { "Client", "Server" })
            {
                bool enabled = key == "Client" ? app.signInClient : app.signInServer;
                string actual = Registration.Read(Registration.RunKey, "CoByte Components Preview " + key);
                string expected = enabled ? Files.Quote(app.Start) + " --" + key.ToLowerInvariant() : null;
                Check(actual == expected, "Sign-in entry does not match " + key);
            }
            string[] args = entry == "auto" ? Array.Empty<string>() : new[] { entry };
            var roles = new List<object>();
            try
            {
                var selected = Launcher.Choose(app, args, () => throw new Exception("Unexpected prompt."));
                Launcher.Start(app, selected, args.Length != 0, info => roles.Add(new {
                    file = info.FileName, args = info.Arguments, session = info.EnvironmentVariables["COBYTE_CLIENT_SESSION"]
                }));
            }
            catch (InvalidOperationException error) when (error.Message.StartsWith("Run setup and select "))
            {
                Check(roles.Count == 0, "The missing role must not start a different component.");
            }
            UI.Reply(roles);
        }

        public static int Main(string[] args)
        {
            if (args.Length == 2 && args[1] == "removed")
            {
                Check(TestShell.Registry.OpenSubKey(Registration.ProductKey) == null, "Registration was not removed.");
                foreach (var role in new[] { "Client", "Server" })
                    Check(Registration.Read(Registration.RunKey, "CoByte Components Preview " + role) == null,
                        "Sign-in registration survived removal.");
                Console.WriteLine("Private Windows hive has no remaining product or sign-in registration.");
                return 0;
            }
            var app = Installation.Load(args[0]);
            if (args.Length == 2) { Plan(app, args[1]); return 0; }
            var client = app.client;
            var server = app.server;
            Check(client != null && server != null, "Start with both payloads installed.");
            int cases = 0;
            foreach (var installed in new[] { Selection.Client, Selection.Server, Selection.Both })
            {
                app.client = installed.HasFlag(Selection.Client) ? client : null;
                app.server = installed.HasFlag(Selection.Server) ? server : null;
                foreach (var request in new[] { Selection.None, Selection.Client, Selection.Server })
                {
                    string[] argv = request == Selection.None ? Array.Empty<string>() :
                        new[] { request == Selection.Client ? "--client" : "--server" };
                    Func<Selection> choose = () => Launcher.Choose(app, argv, () => throw new Exception("Unexpected prompt."));
                    if (request != Selection.None && !installed.HasFlag(request)) Reject(() => choose());
                    else
                    {
                        var selected = choose();
                        Check(selected == (request == Selection.None ? installed : request), "Wrong entry.");
                        var launched = new List<ProcessStartInfo>();
                        Launcher.Start(app, selected, argv.Length == 1, launched.Add);
                        Check(launched.Count == (selected == Selection.Both ? 2 : 1), "Wrong process count.");
                        if (selected.HasFlag(Selection.Server))
                        {
                            Check(launched.First().FileName == app.Manager, "Expected Server first.");
                            Check(launched.First().Arguments == (request == Selection.Server ? "--open" : "--background"), "Wrong activation.");
                        }
                        if (selected.HasFlag(Selection.Client)) Check(launched.Last().FileName == app.ClientPath, "Wrong Client.");
                        if (selected == Selection.Both)
                            Check(launched.First().EnvironmentVariables["COBYTE_CLIENT_SESSION"] ==
                                launched.Last().EnvironmentVariables["COBYTE_CLIENT_SESSION"], "Session must match.");
                    }
                    cases++;
                }
            }
            Reject(() => Launcher.Choose(app, new[] {"--server", "--client"}, () => DialogResult.Yes));
            Reject(() => Launcher.Choose(app, new[] {"--unknown"}, () => DialogResult.Yes));
            Check(!app.Options().stopOnQuit && !app.signInClient && !app.signInServer, "Unsafe defaults.");
            Files.Write(app.PrefPath, Files.Json(new UserOptions {launch="ask"}));
            foreach (var answer in new[] {DialogResult.Yes, DialogResult.No, DialogResult.Cancel})
            {
                var actual = Launcher.Choose(app, Array.Empty<string>(), () => answer);
                var expected = answer == DialogResult.Yes ? Selection.Both : answer == DialogResult.No ? Selection.Client : Selection.None;
                Check(actual == expected, "Wrong ask result.");
                if (actual == Selection.None) Launcher.Start(app, actual, false, start=>throw new Exception("Cancel spawned a process."));
            }
            Files.Write(app.PrefPath, Files.Json(new UserOptions {launch="client",stopOnQuit=true}));
            Check(Launcher.Choose(app, Array.Empty<string>(), () => throw new Exception()) == Selection.Client, "Preference ignored.");
            Check(Launcher.Choose(app, new[] {"--server"}, () => throw new Exception()) == Selection.Server, "Forced Server ignored.");
            Check(app.Options().launch == "client" && app.Options().stopOnQuit, "Explicit entry changed defaults.");
            Files.Write(app.PrefPath, Files.Json(new UserOptions()));
            var copy = Files.Decode<Installation>(Files.Json(app));
            copy.client.directory = @"..\..\other";
            Reject(() => copy.Check(app.Root));
            copy.client = client;
            copy.server.protocol++;
            Reject(() => copy.Check(app.Root));
            copy.server.protocol--;
            copy.id = "not-an-id";
            Reject(() => copy.Check(app.Root));
            Console.WriteLine("Verified " + cases + " launch routes, conflicting arguments, preferences, cancel and manifest validation.");
            return 0;
        }
    }
}
#endif
