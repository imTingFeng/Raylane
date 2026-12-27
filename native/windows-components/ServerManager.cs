using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using static Raylane.Components.UI;

[assembly: System.Reflection.AssemblyTitle("Raylane Server")]

namespace Raylane.Components
{
    internal sealed class ServerManager : ApplicationContext
    {
        private readonly Installation app;
        private readonly NotifyIcon tray;
        private readonly ContextMenuStrip menu = new ContextMenuStrip();
        private readonly Timer timer = new Timer { Interval = 2500 };
        private readonly ManagerChannel channel;
        private readonly ServiceControl control;
        private readonly ToolStripMenuItem summary;
        private readonly ToolStripMenuItem details;
        private readonly ToolStripMenuItem client;
        private readonly ToolStripMenuItem pair;
        private readonly ToolStripMenuItem start;
        private readonly ToolStripMenuItem stop;
        private readonly ToolStripMenuItem restart;
        private readonly ToolStripMenuItem cancel;
        private readonly ToolStripMenuItem signIn;
        private readonly ToolStripMenuItem exit;
        private readonly string initial;
        private bool ending;

        private ToolStripMenuItem Item(string label, Action onClick)
        {
            var item = new ToolStripMenuItem(T(label));
            item.Click += (sender, args) =>
            {
                try { onClick(); }
                catch (Exception error) { Show(error.GetBaseException().Message, MessageBoxIcon.Warning); }
            };
            menu.Items.Add(item);
            return item;
        }

        private static string Activity(Status status)
        {
            if (!status.running.HasValue) return T("Activity unavailable");
            return T("Running") + " " + status.running + "   " + T("Queued") + " " + status.queued +
                "   " + T("Approvals") + " " + status.approvals + "   " + T("Questions") + " " + status.questions +
                "\n" + T("Delegated") + " " + status.delegated + "   " + T("Background") + " " + status.background +
                "   " + T("Scheduled") + " " + status.scheduled + "   " + T("Terminals") + " " + status.terminals +
                "   " + T("Connections") + " " + status.clients;
        }

        private static Decision ConfirmStop(Status status)
        {
#if COMPONENT_TEST
            return TestShell.Confirm(status);
#else
            var answer = MessageBox.Show(Activity(status) + "\n\n" +
                T("Work is active. Yes waits for work to finish. No lets you review interruption. Cancel keeps Server running."),
                Installation.DisplayName, MessageBoxButtons.YesNoCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button3);
            if (answer == DialogResult.Yes) return Decision.Finish;
            if (answer == DialogResult.No &&
                MessageBox.Show(T("Interrupt active work and disconnect all clients now? Unsaved progress may be lost."),
                    Installation.DisplayName, MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                    MessageBoxDefaultButton.Button2) == DialogResult.Yes) return Decision.Interrupt;
            return Decision.Cancel;
#endif
        }

        private static bool ConfirmPair(Status status)
        {
#if COMPONENT_TEST
            return TestShell.Pair(status);
#else
            return MessageBox.Show(T("Allow this Client to pair with the local Server?") + "\n\n" +
                status.origin + "\n" + status.environmentId + "\n" + status.serverVersion,
                Installation.DisplayName, MessageBoxButtons.YesNo, MessageBoxIcon.Question,
                MessageBoxDefaultButton.Button2) == DialogResult.Yes;
#endif
        }

        private void ShowPairing()
        {
            var link = ServiceControl.IssuePairing(app, ConfirmPair, out _);
            if (link == null) return;
            using (var dialog = new Form { Text = T("Pair Client"), StartPosition = FormStartPosition.CenterScreen,
                Width = 540, Height = 160, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false })
            using (var expiry = new Timer { Interval = 120000 })
            {
                dialog.Controls.Add(new Label { Top = 18, Left = 16, Width = 485, Height = 36,
                    Text = T("Copy this one-use link to a trusted local Client. It expires in two minutes.") });
                dialog.Controls.Add(new TextBox { Top = 62, Left = 16, Width = 484, ReadOnly = true, Text = link });
                expiry.Tick += (sender, args) => dialog.Close();
                expiry.Start();
                dialog.ShowDialog();
            }
        }

        private void ShowStatus()
        {
            var value = control.Current;
            Show("Raylane Server " + app.server.version + " · " + T(value.state) +
                "\n" + (value.origin ?? "") + "\n" + Activity(value) +
                (value.reason == null ? "" : "\n\n" + T(value.reason)));
        }

        private void Update()
        {
            var status = control.Current;
            tray.Text = "Raylane Server · " + T(status.state);
            summary.Text = "Raylane Server " + app.server.version + " · " + T(status.state);
            details.Text = status.reason == null ? (status.origin == null ? T("Show status") :
                status.origin + " · " + Activity(status).Split('\n')[0]) : T(status.reason);
            start.Enabled = !control.Active && (status.state == "stopped" || status.state == "failed" ||
                status.state == "unknown");
            pair.Enabled = !control.Active && status.Managed && status.state != "waiting";
            stop.Enabled = restart.Enabled = !control.Active && status.Managed && !control.Waiting;
            cancel.Visible = status.state == "waiting" || control.Waiting;
            exit.Enabled = !control.Active && !control.Waiting;
            try
            {
                var current = Installation.Load(app.Root);
                client.Visible = current.client != null;
                signIn.Checked = current.signInServer;
            }
            catch (Exception) { client.Visible = false; }
        }

        private void OpenLog()
        {
            string folder = Path.Combine(app.ServerHome, "userdata", "logs");
            Files.NoLinks(folder);
            Directory.CreateDirectory(folder);
            Process.Start(new ProcessStartInfo(folder) {UseShellExecute = true})?.Dispose();
        }

        private void ToggleSignIn()
        {
            using (new Lease(app.Root))
            {
                var current = Installation.Load(app.Root);
                SignIn(current, false, !current.signInServer);
                Update();
            }
        }

        private async Task<Status> Invoke(string action, string session = null, bool remote = false)
        {
            if (ending) return new Status {state = "exiting"};
            var pending = control.Run(action, session);
            Update();
            var status = await pending;
            if (ending) return status;
            Update();
            if (status.state == "exiting" && !remote) End();
            else if (action == "open") ShowStatus();
            else if (status.state == "failed" && action != "tick" && action != "status")
                tray.ShowBalloonTip(6000, "Raylane Server", T(status.reason), ToolTipIcon.Error);
            return status;
        }

        private void End()
        {
            if (ending) return;
            ending = true;
            timer.Stop();
            tray.Visible = false;
            ExitThread();
        }

        private async void Begin(object sender, EventArgs args)
        {
            Application.Idle -= Begin;
            try
            {
                var listening = channel.Listen(cmd => Invoke(cmd.action, cmd.session, true), End);
                timer.Start();
                await Invoke(initial, ManagerChannel.Session);
                await listening;
            }
            catch (Exception error)
            {
                if (!ending) { Show(error.Message, MessageBoxIcon.Warning); End(); }
            }
        }

        public ServerManager(Installation app, string initial, ManagerChannel channel)
        {
            this.app = app;
            this.channel = channel;
            this.initial = initial;
            control = new ServiceControl(app, ConfirmStop);
            summary = Item("Show status", ShowStatus);
            details = Item("Show status", ShowStatus);
            menu.Items.Add(new ToolStripSeparator());
            client = Item("Open Client", () => Process.Start(Files.StartInfo(app.Start, "--client")).Dispose());
            pair = Item("Pair Client", ShowPairing);
            Item("Open logs", OpenLog);
            menu.Items.Add(new ToolStripSeparator());
            start = Item("Start", () => _ = Invoke("start"));
            stop = Item("Stop", () => _ = Invoke("stop"));
            restart = Item("Restart", () => _ = Invoke("restart"));
            cancel = Item("Cancel pending stop", () => _ = Invoke("cancel"));
            signIn = Item("Start Server at sign-in", ToggleSignIn);
            menu.Items.Add(new ToolStripSeparator());
            exit = Item("Exit Server", () => _ = Invoke("exit"));
            tray = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(app.Manager), ContextMenuStrip = menu };
            tray.DoubleClick += (sender, args) => ShowStatus();
            menu.Opening += (sender, args) => Update();
            Update();
#if !COMPONENT_TEST
            tray.Visible = true;
#else
            TestShell.Ready();
#endif
            timer.Tick += async (sender, args) => await Invoke("tick");
            Application.Idle += Begin;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                timer.Dispose();
                tray.Icon?.Dispose();
                tray.Dispose();
                menu.Dispose();
            }
            base.Dispose(disposing);
        }

        // Electron can be placed in a kill-on-close job. Start the resident tray
        // through Windows, like the existing independent local-update coordinator.
        private static void Attach(Installation app)
        {
            using (var process = new ManagementClass("Win32_Process"))
            using (var settings = new ManagementClass("Win32_ProcessStartup"))
            using (var startup = settings.CreateInstance())
            using (var parameters = process.GetMethodParameters("Create"))
            {
                string[] names = {
                    "SystemDrive", "SystemRoot", "windir", "COMSPEC", "ProgramFiles", "ProgramFiles(x86)",
                    "ProgramData", "USERNAME", "USERDOMAIN", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH",
                    "APPDATA", "LOCALAPPDATA", "Path", "PATHEXT", "TEMP", "TMP", "NUMBER_OF_PROCESSORS",
                    "PROCESSOR_ARCHITECTURE", "LANG", "RAYLANE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
#if COMPONENT_TEST
                    "RAYLANE_COMPONENT_LAB", "RAYLANE_DISABLE_AUTO_UPDATE", "RAYLANE_ENVIRONMENT_LABEL",
#endif
                };
                startup["EnvironmentVariables"] = names.Where(key => Environment.GetEnvironmentVariable(key) != null)
                    .Select(key => key + "=" + Environment.GetEnvironmentVariable(key)).ToArray();
                startup["ShowWindow"] = (ushort)0;
                parameters["CommandLine"] = Files.Quote(app.Manager) + " --attach";
                parameters["CurrentDirectory"] = Path.GetDirectoryName(app.Manager);
                parameters["ProcessStartupInformation"] = startup;
                using (var result = process.InvokeMethod("Create", parameters, null))
                    if ((uint)result["ReturnValue"] != 0) throw new IOException("Start Server from the Server shortcut.");
            }
        }

        private static Status Control(Installation app, ManagerChannel channel, string action)
        {
            if (action != "start" && action != "status" && action != "stop" && action != "restart" &&
                action != "cancel" && action != "on-quit" && action != "maintain" && action != "exit")
                throw new InvalidOperationException("Invalid action.");
            try { return channel.Send(action, 280); }
            catch (TimeoutException)
            {
                // No resident manager. Never let a read or a quit notification start a host.
                var host = new LocalHost(app);
                var status = host.Snapshot();
                if (action == "status" || action == "on-quit" && !host.StartedBy(ManagerChannel.Session) ||
                    action == "maintain" && status.state == "stopped") return status;
                if (action != "start" && action != "restart" && !status.Managed) return status;
                Attach(app);
                return channel.Send(action, 20000);
            }
        }

        [STAThread]
        public static int Main(string[] args)
        {
            bool control = args.Length == 2 && args[0] == "--control";
            try
            {
                var directory = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
                var app = Installation.Load(directory.Parent.Parent.FullName,
                    control && (args[1] == "maintain" || args[1] == "status") ||
                    args.Length == 1 && args[0] == "--attach");
                if (app.server == null || !Files.Same(directory.FullName, Path.GetDirectoryName(app.Manager)))
                    throw new InvalidOperationException("This Server version is no longer active.");
                using (var channel = new ManagerChannel(app))
                {
                    if (control)
                    {
                        if (!Console.IsOutputRedirected) throw new InvalidOperationException("Use Client settings.");
                        Files.CommitStartup();
                        if (args[1] == "pair")
                        {
                            var options = app.Options();
                            var pairUrl = ServiceControl.IssuePairing(app, ConfirmPair, out var status);
                            // Older clients read only pairUrl. Bind new clients to the host verified at consent.
                            Reply(new { pairUrl, context = new {
                                installed = true, options.launch, options.stopOnQuit, app.signInClient, app.signInServer,
                                status.state, status.origin, status.environmentId, status.serverVersion
                            } });
                        }
                        else Reply(Control(app, channel, args[1]));
                        return 0;
                    }
                    if (args.Length != 1 || (args[0] != "--open" && args[0] != "--background" && args[0] != "--attach"))
                        throw new ArgumentException("Use the Raylane Server shortcut.");
                    var name = Files.Name(app.ServerHome + "|tray");
                    using (var mutex = new System.Threading.Mutex(true, name, out var first))
                    {
                        if (!first)
                        {
                            Files.CommitStartup();
                            if (args[0] != "--attach") channel.Send(args[0] == "--open" ? "open" : "start", 8000);
                            return 0;
                        }
                        Application.EnableVisualStyles();
                        Application.SetCompatibleTextRenderingDefault(false);
                        using (var tray = new ServerManager(app, args[0] == "--attach" ? "tick" : "start", channel))
                        {
                            Files.CommitStartup();
                            Application.Run(tray);
                        }
                        mutex.ReleaseMutex();
                        return 0;
                    }
                }
            }
            catch (Exception error)
            {
#if COMPONENT_TEST
                if (control) TestShell.Message(error.GetBaseException().Message);
#endif
                if (!control) Show(error.GetBaseException().Message, MessageBoxIcon.Error);
                return 1;
            }
        }
    }
}
