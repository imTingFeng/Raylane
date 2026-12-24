using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using static Raylane.Components.UI;

[assembly: System.Reflection.AssemblyTitle("Raylane")]

namespace Raylane.Components
{
    [Flags]
    internal enum Selection { None = 0, Client = 1, Server = 2, Both = 3 }

    internal static class Launcher
    {
        internal static Selection Choose(Installation app, string[] args, Func<DialogResult> ask)
        {
            if (args.Length > 1) throw new ArgumentException("Specify only one entry point.");
            if (args.Length == 1)
            {
                if (args[0] == "--client")
                    return app.client != null ? Selection.Client :
                        throw new InvalidOperationException("Run setup and select Client to add this component.");
                if (args[0] == "--server")
                    return app.server != null ? Selection.Server :
                        throw new InvalidOperationException("Run setup and select Server to add this component.");
                throw new ArgumentException("Use the Raylane shortcut, --client or --server.");
            }
            if (app.client == null) return Selection.Server;
            if (app.server == null) return Selection.Client;
            var launch = app.Options().launch;
            if (launch == "client") return Selection.Client;
            if (launch != "ask") return Selection.Both;
            var answer = ask();
            return answer == DialogResult.Yes ? Selection.Both :
                answer == DialogResult.No ? Selection.Client : Selection.None;
        }

        private static void Preferences(Installation app, string action)
        {
            if (!Console.IsOutputRedirected) throw new InvalidOperationException("Use Client settings.");
            var options = app.Options();
            switch (action)
            {
                case "settings": break;
                case "both": case "ask": case "client":
                    options.launch = action;
                    Files.Write(app.PrefPath, Files.Json(options));
                    break;
                case "keep": case "stop-on-quit":
                    options.stopOnQuit = action == "stop-on-quit";
                    Files.Write(app.PrefPath, Files.Json(options));
                    break;
                case "client-login-on": case "client-login-off":
                    SignIn(app, true, action == "client-login-on"); break;
                case "server-login-on": case "server-login-off":
                    SignIn(app, false, action == "server-login-on"); break;
                default: throw new ArgumentException("Unknown component setting.");
            }
            Reply(new { installed = app.server != null, options.launch, options.stopOnQuit,
                app.signInClient, app.signInServer });
        }

        internal static void Start(Installation app, Selection selected, bool explicitServer, Action<ProcessStartInfo> spawn)
        {
            if (selected == Selection.None) return;
            bool openClient = selected.HasFlag(Selection.Client);
            string session = openClient ? Guid.NewGuid().ToString("N") : null;
            string client = openClient ? app.ClientPath : null;
            if (selected.HasFlag(Selection.Server))
            {
                try
                {
                    var start = Files.StartInfo(app.Manager, explicitServer ? "--open" : "--background");
                    if (session != null) start.EnvironmentVariables["RAYLANE_CLIENT_SESSION"] = session;
                    else start.EnvironmentVariables.Remove("RAYLANE_CLIENT_SESSION");
                    spawn(start);
                }
                catch (Exception error) when (openClient)
                {
                    OpenClient(client, session, spawn);
                    Show(T("Could not start Server. The Client can still connect remotely.") + "\n" + error.Message,
                        MessageBoxIcon.Warning);
                    return;
                }
            }
            if (openClient) OpenClient(client, session, spawn);
        }

        private static void OpenClient(string file, string session, Action<ProcessStartInfo> spawn)
        {
            var start = Files.StartInfo(file, "");
            start.EnvironmentVariables["RAYLANE_CLIENT_SESSION"] = session;
            spawn(start);
        }

        [STAThread]
        public static int Main(string[] args)
        {
            bool settings = args.Length == 2 && args[0] == "--preferences";
            try
            {
                var root = Files.Canonical(AppDomain.CurrentDomain.BaseDirectory);
                using (new Lease(root))
                {
                    var app = Installation.Load(root);
                    Files.CommitStartup();
                    if (settings) Preferences(app, args[1]);
                    else
                    {
                        var selected = Choose(app, args, () => MessageBox.Show(T("Start local Server with Client?\nYes starts both. No opens Client only."),
                            Installation.DisplayName, MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question));
                        Start(app, selected, args.Length == 1, info => Process.Start(info).Dispose());
                    }
                }
                return 0;
            }
            catch (Exception error)
            {
#if COMPONENT_TEST
                if (settings) TestShell.Message(error.ToString());
#endif
                if (!settings) Show(error.Message, MessageBoxIcon.Error);
                return 1;
            }
        }
    }
}
