#if COMPONENT_TEST
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace Raylane.Components
{
    // The installer gets a desktop that is never made visible. All window searches
    // are rooted in that desktop. No global input or foreground changes are needed.
    internal sealed class PrivateDesktop : IDisposable
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct Startup
        {
            public int length;
            public string reserved, desktop, title;
            public uint x, y, width, height, columns, rows, attributes, flags;
            public ushort show, bytes;
            public IntPtr data, input, output, error;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct Launch
        {
            public IntPtr process, thread;
            public int pid, tid;
        }
        private delegate bool Visit(IntPtr window, IntPtr data);
        [DllImport("user32", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr attributes);
        [DllImport("user32", SetLastError = true)] private static extern bool SetThreadDesktop(IntPtr desktop);
        [DllImport("user32")] private static extern IntPtr GetThreadDesktop(uint tid);
        [DllImport("kernel32")] private static extern uint GetCurrentThreadId();
        [DllImport("user32")] private static extern bool CloseDesktop(IntPtr desktop);
        [DllImport("user32")] private static extern bool EnumDesktopWindows(IntPtr desktop, Visit callback, IntPtr data);
        [DllImport("user32")] private static extern bool EnumChildWindows(IntPtr parent, Visit callback, IntPtr data);
        [DllImport("user32")] private static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32")] internal static extern bool IsWindowEnabled(IntPtr window);
        [DllImport("user32")] internal static extern int GetDlgCtrlID(IntPtr window);
        [DllImport("user32", CharSet = CharSet.Unicode)] private static extern int GetClassNameW(IntPtr window, StringBuilder text, int length);
        [DllImport("user32", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(IntPtr window, StringBuilder text, int length);
        [DllImport("user32")] internal static extern IntPtr GetDlgItem(IntPtr window, int id);
        [DllImport("user32")] private static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
        [DllImport("user32")] private static extern IntPtr SendMessageTimeoutW(IntPtr window, int message, IntPtr w, IntPtr l, int flags, int ms, out IntPtr result);
        [DllImport("user32")] private static extern bool PostMessageW(IntPtr window, int message, IntPtr w, IntPtr l);
        [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CreateProcessW(string file, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes,
            bool inherit, int flags, IntPtr environment, string cwd, ref Startup startup, out Launch info);
        [DllImport("kernel32")] private static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32")] private static extern bool GetExitCodeProcess(IntPtr process, out int code);

        private readonly string name = "RaylaneWizard" + Guid.NewGuid().ToString("N");
        private readonly IntPtr previous = GetThreadDesktop(GetCurrentThreadId());
        private readonly IntPtr desktop;
        private IntPtr handle;
        private Process installer;
        internal IntPtr Window { get; private set; }

        internal PrivateDesktop()
        {
            desktop = CreateDesktopW(name, IntPtr.Zero, IntPtr.Zero, 0, 0x1ff, IntPtr.Zero);
            if (desktop == IntPtr.Zero || !SetThreadDesktop(desktop)) throw new Win32Exception();
        }

        internal static void Check(bool ok, string reason)
        {
            if (!ok) throw new InvalidOperationException(reason);
        }

        internal static void Wait(string reason, Func<bool> ready, int seconds = 20)
        {
            var elapsed = Stopwatch.StartNew();
            while (!ready())
            {
                if (elapsed.Elapsed.TotalSeconds > seconds) throw new TimeoutException("Waiting for " + reason);
                Thread.Sleep(40);
            }
        }

        internal static string Class(IntPtr window)
        {
            var text = new StringBuilder(128);
            GetClassNameW(window, text, text.Capacity);
            return text.ToString();
        }

        internal static string Caption(IntPtr window)
        {
            var text = new StringBuilder(512);
            GetWindowTextW(window, text, text.Capacity);
            return text.ToString();
        }

        private List<IntPtr> Visible(IntPtr parent)
        {
            var result = new List<IntPtr>();
            Visit add = (window, _) => { if (IsWindowVisible(window)) result.Add(window); return true; };
            if (parent == IntPtr.Zero) EnumDesktopWindows(desktop, add, IntPtr.Zero);
            else EnumChildWindows(parent, add, IntPtr.Zero);
            return result;
        }

        internal IEnumerable<IntPtr> Dialogs => Visible(IntPtr.Zero).Where(w => Class(w) == "#32770");
        internal IEnumerable<IntPtr> Controls => Visible(Window);
        internal IntPtr Child(int id) => Controls.FirstOrDefault(h => GetDlgCtrlID(h) == id);
        internal IntPtr Find(string type) => Controls.FirstOrDefault(h => Class(h) == type);
        internal IntPtr Button(int id) => GetDlgItem(Window, id);
        internal IntPtr OtherDialog => Dialogs.FirstOrDefault(w => w != Window);
        internal IntPtr OnlyButton(IntPtr dialog) => Visible(dialog).Single(h => Class(h) == "Button");

        internal static int Send(IntPtr window, int message, int w = 0, int l = 0)
        {
            if (window == IntPtr.Zero || SendMessageTimeoutW(window, message, new IntPtr(w), new IntPtr(l),
                2, 3000, out var result) == IntPtr.Zero) throw new TimeoutException("Installer control did not respond.");
            return unchecked((int)result.ToInt64());
        }

        internal static void Click(IntPtr control)
        {
            Wait("enabled button", () => IsWindowVisible(control) && IsWindowEnabled(control));
            Check(PostMessageW(control, 0xf5, IntPtr.Zero, IntPtr.Zero), "Cannot click installer button.");
        }

        internal static void ToggleSelection(IntPtr tree)
        {
            // NSIS handles Space in its dialog message pump before the tree view.
            Check(PostMessageW(tree, 0x100, new IntPtr(0x20), new IntPtr(1)) &&
                PostMessageW(tree, 0x101, new IntPtr(0x20), new IntPtr(unchecked((int)0xc0000001))),
                "Cannot toggle component.");
        }

        internal void Next()
        {
            Wait("Next", () => IsWindowEnabled(Button(1)));
            Check(PostMessageW(Window, 0x111, new IntPtr(1), Button(1)), "Cannot advance the installer.");
        }

        internal void Open(string path, bool uninstall)
        {
            Check(handle == IntPtr.Zero, "Previous wizard is still active.");
            var info = new Startup { length = Marshal.SizeOf<Startup>(), desktop = name };
            if (!CreateProcessW(path, new StringBuilder(Files.Quote(path)), IntPtr.Zero, IntPtr.Zero, false,
                0x08000000, IntPtr.Zero, Directory.GetCurrentDirectory(), ref info, out var run)) throw new Win32Exception();
            CloseHandle(run.thread);
            handle = run.process;
            installer = Process.GetProcessById(run.pid);
            Wait("wizard", () =>
            {
                Window = Dialogs.FirstOrDefault(w => GetDlgItem(w, 1) != IntPtr.Zero);
                return Window != IntPtr.Zero && IsWindowEnabled(Button(1)) &&
                    Find(uninstall ? "Edit" : "SysTreeView32") != IntPtr.Zero;
            }, 90);
            GetWindowThreadProcessId(Window, out int pid);
            // NSIS relocates its uninstaller to the lab's temporary directory.
            Check(uninstall || pid == run.pid, "Unexpected installer window.");
        }

        internal void Closed(bool cancelled = false)
        {
            Wait("wizard exit", () => installer.HasExited && !Dialogs.Any(), 60);
            Check(GetExitCodeProcess(handle, out int code) && (cancelled ? code == 1 : code == 0),
                "Unexpected installer exit code " + code);
            CloseHandle(handle);
            handle = IntPtr.Zero;
            installer.Dispose();
            installer = null;
        }

        public void Dispose()
        {
            if (handle != IntPtr.Zero)
            {
                if (installer != null && !installer.HasExited)
                {
                    // Only the private wizard launched by this test can be terminated.
                    installer.Kill();
                    installer.WaitForExit();
                }
                installer?.Dispose();
                CloseHandle(handle);
            }
            SetThreadDesktop(previous);
            CloseDesktop(desktop);
        }
    }
}
#endif
