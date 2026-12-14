#if COMPONENT_TEST
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using static CoByte.Components.PrivateDesktop;

namespace CoByte.Components
{
    internal static class TrayTests
    {
        private static async Task<Status> Until(ServiceControl control, string expected)
        {
            var time = Stopwatch.StartNew();
            while (time.Elapsed.TotalSeconds < 110)
            {
                var status = control.Current;
                if (!control.Active && status.state == expected) return status;
                if (!control.Active && status.state == "failed") throw new InvalidOperationException(status.reason);
                await Task.Delay(100);
            }
            throw new TimeoutException("Expected " + expected + ", last tray status was " + control.Current.state);
        }

        private static void CheckPairing(string lab, string origin, Action pair)
        {
            bool shown = false, valid = false;
            using (var timer = new Timer { Interval = 100 })
            {
                timer.Tick += (_, __) =>
                {
                    var dialog = Application.OpenForms.Cast<Form>().FirstOrDefault(f => f.Text == UI.T("Pair Client"));
                    if (dialog == null) return;
                    var box = dialog.Controls.OfType<TextBox>().FirstOrDefault();
                    shown = true;
                    valid = box != null && box.ReadOnly && box.Text.StartsWith(origin + "/#token=") &&
                        box.Text.Length > origin.Length + 12;
                    dialog.Close();
                };
                timer.Start();
                pair();
                Check(!shown, "Pairing dialog displayed without consent.");
                File.WriteAllText(Path.Combine(lab, "consent"), "");
                pair();
                Check(shown && valid, "Missing approved pairing dialog.");
            }
        }

        private static async Task Exercise(Installation app, ServerManager manager, ServiceControl control, string lab)
        {
            // Inspect the rendered menu in the lab assembly without adding public test APIs.
            var menu = Field<ContextMenuStrip>(manager, "menu");
            ToolStripMenuItem Item(string name) => Field<ToolStripMenuItem>(manager, name);
            void Open()
            {
                menu.Show(new System.Drawing.Point(120, 120));
                Check(menu.Visible, "Tray menu was not displayed.");
            }
            void Choose(string name)
            {
                Open();
                var item = Item(name);
                Check(item.Enabled && item.Available, "Unavailable tray action " + name);
                item.PerformClick();
                menu.Close();
            }
            var first = await Until(control, "ready");
            Open();
            Check(first.Managed && first.pid > 0 && !Item("client").Available && !Item("start").Enabled &&
                Item("stop").Enabled && Item("restart").Enabled, "Wrong Server-only menu.");
            Check(Item("summary").Text.StartsWith("Raylane Server " + app.server.version) && Item("details").Text.Contains(first.origin),
                "Incorrect host details.");
            Check(!Item("signIn").Checked && !Item("cancel").Available, "Unexpected initial actions.");
            menu.Close();
            Choose("summary");
            Check(File.ReadAllText(Path.Combine(lab, "message")).Contains(first.origin), "Wrong status origin.");
            Choose("signIn");
            Check(Installation.Load(app.Root).signInServer && Registration.Read(Registration.RunKey,
                "Raylane Preview Server") == Files.Quote(app.Start) + " --server", "Sign-in not enabled.");
            Choose("signIn");
            Check(!Installation.Load(app.Root).signInServer && Registration.Read(Registration.RunKey,
                "Raylane Preview Server") == null, "Sign-in still enabled.");
            CheckPairing(lab, first.origin, () => Choose("pair"));
            Choose("stop");
            await Until(control, "stopped");
            Open();
            Check(Item("start").Enabled && !Item("stop").Enabled && !Item("restart").Enabled &&
                !Item("pair").Enabled, "Wrong stopped menu.");
            menu.Close();
            Choose("start");
            var second = await Until(control, "ready");
            Check(first.pid != second.pid && second.environmentId == first.environmentId, "Start after stop.");
            Choose("restart");
            var third = await Until(control, "ready");
            Check(second.pid != third.pid && third.environmentId == first.environmentId, "Restart changed environment.");
            Choose("exit");
        }

        private static T Field<T>(ServerManager manager, string name) =>
            (T)typeof(ServerManager).GetField(name, BindingFlags.NonPublic | BindingFlags.Instance).GetValue(manager);

        public static int Main(string[] args)
        {
            string lab = Environment.GetEnvironmentVariable("COBYTE_COMPONENT_LAB");
            Check(File.Exists(Path.Combine(lab, ".component-lab")) && Files.Contains(lab, Installation.Home) &&
                Files.Contains(lab, args.Single()), "Expected private test profile.");
            var app = Installation.Load(args[0]);
            Check(app.server != null && app.client == null, "Install only Server for this test.");
            using (var desktop = new PrivateDesktop())
            using (var channel = new ManagerChannel(app))
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var manager = new ServerManager(app, "start", channel))
                {
                    var control = Field<ServiceControl>(manager, "control");
                    Exception failure = null;
                    EventHandler ready = null;
                    ready = async (_, __) =>
                    {
                        Application.Idle -= ready;
                        try { await Exercise(app, manager, control, lab); }
                        catch (Exception error)
                        {
                            failure = error;
                            File.WriteAllText(Path.Combine(lab, "decision"), "Interrupt");
                            await control.Run("exit");
                            Application.ExitThread();
                        }
                    };
                    Application.Idle += ready;
                    Application.Run(manager);
                    if (failure != null) throw failure;
                    Check(control.Current.state == "exiting", "Exit did not release Server.");
                    Console.WriteLine("Tray menu checks passed.");
                }
            }
            return 0;
        }
    }
}
#endif
