#if COMPONENT_TEST
using System;
using System.IO;
using System.Linq;
using static CoByte.Components.PrivateDesktop;

namespace CoByte.Components
{
    internal sealed class WizardTests
    {
        private const int Client = 1, Server = 2, Both = 3;
        private readonly PrivateDesktop ui;
        private readonly string lab = Directory.GetCurrentDirectory();
        private readonly string target = Environment.GetEnvironmentVariable("LAB_Target");
        private readonly string setup = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "TestSetup.exe");
        private string Record => Path.Combine(target, Installation.Record);
        private string LaunchLog => Path.Combine(lab, "Temp", "launch-count");
        private string Profile => Path.Combine(Installation.Home, "client", "test-data");

        private WizardTests(PrivateDesktop desktop)
        {
            ui = desktop;
            Check(Files.Same(lab, Environment.GetEnvironmentVariable("COBYTE_COMPONENT_LAB")) &&
                Files.Same(target, Path.Combine(lab, "中文 Preview")) && !Directory.Exists(target) &&
                Files.Contains(lab, Installation.Home) && Files.Contains(lab, Path.GetTempPath()) &&
                File.Exists(Path.Combine(lab, ".component-lab")) && Registration.Registered == null,
                "Expected a fresh isolated test profile.");
        }

        private void Open(bool remove = false)
        {
            using (var product = TestShell.Registry.OpenSubKey(Registration.ProductKey))
            {
                foreach (string field in new[] {"InstallLocation", "ClientSelected", "ServerSelected",
                    "DesktopShortcut", "ClientLogin", "ServerLogin"})
                    Environment.SetEnvironmentVariable("LAB_" + field, product?.GetValue(field)?.ToString());
            }
            Check(Registration.Registered == null || Files.Same(Registration.Registered, target), "Unexpected registration.");
            ui.Open(remove ? Path.Combine(target, Registration.Uninstall) : setup, remove);
        }

        private bool Checked(int id) => Send(ui.Child(id), 0xf0) == 1;
        private void Enable(int id)
        {
            Check(!Checked(id), "Unexpected initial option " + id);
            Click(ui.Child(id));
            Wait("checkbox " + id, () => Checked(id));
        }

        private void Review(int roles, int previous = 0, int startup = 0)
        {
            Open();
            var tree = ui.Find("SysTreeView32");
            const int getNext = 0x110a, getState = 0x1127, select = 0x110b;
            int client = Send(tree, getNext), server = Send(tree, getNext, 1, client);
            Check(client != 0 && server != 0 && Send(tree, getNext, 1, server) == 0, "Expected two components.");
            bool Selected(int item) => (Send(tree, getState, item, 0xf000) & 0xf000) == 0x2000;
            void Select(int item, bool enabled)
            {
                if (Selected(item) == enabled) return;
                Send(tree, select, 9, item);
                ToggleSelection(tree);
                Wait("component selection", () => Selected(item) == enabled);
            }
            int expected = previous == 0 ? Both : previous;
            Check(Selected(client) == ((expected & Client) != 0) && Selected(server) == ((expected & Server) != 0),
                "The wizard did not restore its expected selection.");
            if (previous == 0)
            {
                Select(client, false);
                Select(server, false);
                if (IsWindowEnabled(ui.Button(1)))
                {
                    ui.Next();
                    Wait("empty selection warning", () => ui.OtherDialog != IntPtr.Zero);
                    Click(ui.OnlyButton(ui.OtherDialog));
                    Wait("selection page", () => ui.OtherDialog == IntPtr.Zero && IsWindowEnabled(ui.Window));
                    Check(ui.Find("SysTreeView32") == tree, "Accepted empty selection.");
                }
            }
            Select(client, (roles & Client) != 0);
            Select(server, (roles & Server) != 0);
            ui.Next();
            Wait("directory", () => ui.Find("Edit") != IntPtr.Zero);
            ui.Next();
            Wait("review", () => ui.Child(1203) != IntPtr.Zero && IsWindowEnabled(ui.Button(1)));
            Check(Caption(ui.Child(1200)) == target && Checked(1201), "Unexpected review location or shortcut.");
            foreach (int role in new[] { Client, Server })
            {
                var id = 1201 + role;
                Check(IsWindowEnabled(ui.Child(id)) == ((roles & role) != 0), "Sign-in availability.");
                Check(Checked(id) == ((startup & role) != 0), "Saved sign-in setting.");
                Check((ui.Child(id + 2) != IntPtr.Zero) == ((roles & previous & role) != 0), "Repair availability.");
            }
        }

        private void Extract()
        {
            ui.Next();
            Wait("cancellable extraction", () => ui.Find("msctls_progress32") != IntPtr.Zero && IsWindowEnabled(ui.Button(2)));
        }

        private void Cancel(bool extracting, bool confirm)
        {
            string before = File.Exists(Record) ? File.ReadAllText(Record) : null;
            Click(ui.Button(2));
            Wait("cancel confirmation", () => ui.OtherDialog != IntPtr.Zero && GetDlgItem(ui.OtherDialog, 6) != IntPtr.Zero);
            if (extracting)
            {
                // Leave the modal open until the worker reaches the activation boundary.
                Wait("fully extracted files", () => !IsWindowEnabled(ui.Button(2)) &&
                    Directory.EnumerateFiles(Path.GetTempPath(), "ComponentSetup.exe", SearchOption.AllDirectories).Any(), 150);
                Check(!File.Exists(Path.Combine(target, Installation.Journal)) &&
                    (before != null || !Directory.Exists(target)), "Activation started behind the confirmation dialog.");
            }
            Click(GetDlgItem(ui.OtherDialog, confirm ? 6 : 7));
            if (!confirm) return;
            ui.Closed(true);
            Check(before == (File.Exists(Record) ? File.ReadAllText(Record) : null), "Cancel changed the active record.");
            if (before == null)
                Check(Registration.Registered == null && !Directory.Exists(Path.Combine(lab, "Shell")), "Cancel registered a product.");
        }

        private Installation Verify(int roles, int startup)
        {
            var app = Installation.Load(target);
            Check(Registration.Registered == target && File.Exists(Path.Combine(target, Registration.Uninstall)),
                "Expected one registered preview.");
            Check(Registration.Read(Registration.ProductKey, "DisplayName") == "Raylane Preview" &&
                Registration.Read(Registration.ProductKey, "Publisher") == "Raylane", "Incorrect product branding.");
            Check((app.client != null) == ((roles & Client) != 0) && (app.server != null) == ((roles & Server) != 0),
                "Activation selected the wrong roles.");
            var links = Path.Combine(TestShell.Folder(Environment.SpecialFolder.Programs), "Raylane Preview");
            Check(File.Exists(Path.Combine(links, "Raylane.lnk")) &&
                File.Exists(Path.Combine(TestShell.Folder(Environment.SpecialFolder.DesktopDirectory), "Raylane Preview.lnk")),
                "Missing default shortcut.");
            foreach (string name in new[] { "Client", "Server" })
            {
                int role = name == "Client" ? Client : Server;
                Check(File.Exists(Path.Combine(links, "Raylane " + name + ".lnk")) == ((roles & role) != 0), "Role shortcut.");
                string command = (startup & role) == 0 ? null : Files.Quote(app.Start) + " --" + name.ToLowerInvariant();
                Check(Registration.Read(Registration.RunKey, "Raylane Preview " + name) == command,
                    "Unexpected sign-in command.");
            }
            Check(!File.Exists(Path.Combine(target, Installation.Journal)), "Uncommitted transaction.");
            if (app.client != null) Check(File.Exists(app.ClientPath), "Missing Client executable.");
            if (app.server != null) Check(File.Exists(app.Manager), "Missing Server manager.");
            return app;
        }

        private Installation Finish(int roles, int startup, bool fresh = false)
        {
            IntPtr LaunchOption() => ui.Controls.FirstOrDefault(h => Class(h) == "Button" && GetDlgCtrlID(h) >= 1200);
            Wait("finish page", () => IsWindowEnabled(ui.Button(1)) && ui.Find("msctls_progress32") == IntPtr.Zero &&
                LaunchOption() != IntPtr.Zero, 180);
            Check((Send(LaunchOption(), 0xf0) == 1) == fresh, "Unexpected launch choice.");
            ui.Next();
            ui.Closed();
            Check(File.ReadAllText(LaunchLog) == "1", "Expected just one launch request across install and maintenance.");
            return Verify(roles, startup);
        }

        private void Maintain(Installation first)
        {
            Review(Both, Client, Client);
            Cancel(false, true);
            Verify(Client, Client);
            Review(Both, Client, Client);
            Extract();
            Cancel(true, true);
            Verify(Client, Client);
            var programs = TestShell.Folder(Environment.SpecialFolder.Programs);
            var desktop = TestShell.Folder(Environment.SpecialFolder.DesktopDirectory);
            var legacy = Directory.CreateDirectory(Path.Combine(programs, "CoByte Preview")).FullName;
            foreach (var suffix in new[] { ".lnk", " Client.lnk" })
                File.Move(Path.Combine(programs, "Raylane Preview", "Raylane" + suffix), Path.Combine(legacy, "CoByte" + suffix));
            var oldShortcut = Path.Combine(desktop, "CoByte Preview.lnk");
            File.Move(Path.Combine(desktop, "Raylane Preview.lnk"), oldShortcut);
            using (var startup = TestShell.Registry.OpenSubKey(Registration.RunKey, true))
            {
                startup.SetValue("CoByte Components Preview Client", startup.GetValue("Raylane Preview Client"));
                startup.DeleteValue("Raylane Preview Client");
                startup.SetValue("CoByte Components Preview Server", "unrelated");
            }
            Review(Both, Client, Client);
            Enable(1203);
            Extract();
            var both = Finish(Both, Both);
            Check(!Directory.Exists(legacy) && !File.Exists(oldShortcut) &&
                Registration.Read(Registration.RunKey, "CoByte Components Preview Client") == null &&
                Registration.Read(Registration.RunKey, "CoByte Components Preview Server") == "unrelated",
                "Maintenance must replace only the previous preview's shortcuts and sign-in entries.");
            Console.WriteLine("Migrated owned preview shortcuts and sign-in entries without changing unrelated entries.");
            Check(both.id == first.id && both.client.directory == first.client.directory, "Adding Server changed Client.");
            Review(Both, Both, Both);
            Enable(1204);
            Extract();
            var repaired = Finish(Both, Both);
            Check(repaired.client.directory != both.client.directory && repaired.server.directory == both.server.directory,
                "Repair must replace only Client.");
            Review(Server, Both, Both);
            Extract();
            var server = Finish(Server, Server);
            Check(server.server.directory == repaired.server.directory, "Removing Client touched Server.");
            Review(Both, Server, Server);
            Enable(1205);
            Extract();
            var added = Finish(Both, Server);
            Check(added.server.directory != server.server.directory, "Server repair did not replace Server.");
            Review(Client, Both, Server);
            Extract();
            var last = Finish(Client, 0);
            Check(last.id == first.id && last.client.directory == added.client.directory, "Removing Server touched Client.");
            Console.WriteLine("Passed add, repair, partial removal and maintenance cancellation.");
        }

        private void Run(int roles)
        {
            if (roles == Client)
            {
                Review(Both);
                Extract();
                Cancel(true, true);
            }
            Review(roles);
            if (roles == Client) Enable(1202);
            Extract();
            if (roles == Client) Cancel(true, false);
            var app = Finish(roles, roles == Client ? Client : 0, true);
            Directory.CreateDirectory(Path.GetDirectoryName(Profile));
            File.WriteAllText(Profile, "retain");
            if (roles == Client) Maintain(app);
            Open(true);
            ui.Next();
            Wait("uninstall", () => !File.Exists(Record) && IsWindowEnabled(ui.Button(1)) &&
                ui.Find("msctls_progress32") == IntPtr.Zero, 150);
            ui.Next();
            ui.Closed();
            Check(Registration.Registered == null && !File.Exists(Path.Combine(target, Registration.Uninstall)) &&
                !Directory.EnumerateFiles(Path.Combine(lab, "Shell"), "*.lnk", SearchOption.AllDirectories).Any() &&
                File.ReadAllText(Profile) == "retain", "Uninstall left a registration or removed data.");
            Console.WriteLine("Passed fresh selection, finish and uninstall.");
        }

        public static int Main(string[] args)
        {
            try
            {
                int roles = args.Single() == "Client" ? Client : args[0] == "Server" ? Server :
                    args[0] == "Both" ? Both : throw new ArgumentException("Unknown test selection.");
                Console.WriteLine("Private wizard for " + args[0]);
                using (var desktop = new PrivateDesktop()) new WizardTests(desktop).Run(roles);
                return 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine(error);
                return 1;
            }
        }
    }
}
#endif
