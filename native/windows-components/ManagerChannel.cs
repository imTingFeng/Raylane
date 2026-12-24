using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace Raylane.Components
{
    // Second launches and the Client send verbs to the tray in this Windows session.
    // Pairing credentials never travel through this pipe.
    internal sealed class ManagerChannel : IDisposable
    {
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint pid);

        internal sealed class Command
        {
            public string action { get; set; }
            public string session { get; set; }
        }

        private readonly Installation app;
        private readonly string name;
        private readonly CancellationTokenSource shutdown = new CancellationTokenSource();
        private NamedPipeServerStream listener;
        public ManagerChannel(Installation app)
        {
            this.app = app;
            name = Files.Name(app.ServerHome + "|" + Process.GetCurrentProcess().SessionId);
        }

        public static string Session
        {
            get
            {
                string id = Environment.GetEnvironmentVariable("RAYLANE_CLIENT_SESSION");
                return Guid.TryParseExact(id, "N", out _) ? id : null;
            }
        }

        public Status Send(string action, int connectTimeout = 1600)
        {
            using (var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous,
                TokenImpersonationLevel.Identification))
            {
                pipe.Connect(connectTimeout);
                if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle, out var pid))
                    throw new IOException("Manager is unavailable.");
                using (var process = Process.GetProcessById((int)pid))
                    if (!Files.Same(process.MainModule.FileName,
                        Path.Combine(Path.GetDirectoryName(app.Manager), Installation.ManagerWorker)))
                        throw new IOException("The running tray belongs to a different installation.");
                using (var writer = new StreamWriter(pipe, Files.Utf8, 1024, true) {AutoFlush = true})
                using (var reader = new StreamReader(pipe, Files.Utf8, false, 1024, true))
                {
                    writer.WriteLine(Files.Json(new Command{action = action, session = Session}));
                    var reply = reader.ReadLineAsync();
                    if (!reply.Wait(action == "status" ? 10000 : 180000) || reply.Result == null)
                        throw new IOException("Manager did not confirm the request.");
                    return Files.Decode<Status>(reply.Result);
                }
            }
        }

        private NamedPipeServerStream Open()
        {
            var security = new PipeSecurity();
            security.SetAccessRuleProtection(true, false);
            security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,
                PipeAccessRights.FullControl, AccessControlType.Allow));
            return new NamedPipeServerStream(name, PipeDirection.InOut, NamedPipeServerStream.MaxAllowedServerInstances,
                PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 4096, 4096, security);
        }

        public async Task Listen(Func<Command, Task<Status>> dispatch, Action finish)
        {
            while (!shutdown.IsCancellationRequested)
            {
                try
                {
                    listener = Open();
                    await listener.WaitForConnectionAsync(shutdown.Token);
                    if (shutdown.IsCancellationRequested) break;
                    _ = Respond(listener, dispatch, finish);
                }
                catch (Exception) when (shutdown.IsCancellationRequested) { return; }
            }
        }

        private static async Task Respond(NamedPipeServerStream pipe, Func<Command, Task<Status>> dispatch, Action finish)
        {
            using (pipe)
            {
                bool close = false;
                try
                {
                    var input = new char[512];
                    using (var reader = new StreamReader(pipe, Files.Utf8, false, 512, true))
                    using (var writer = new StreamWriter(pipe, Files.Utf8, 512, true) {AutoFlush = true})
                    {
                        var read = reader.ReadAsync(input, 0, input.Length);
                        if (await Task.WhenAny(read, Task.Delay(3000)) != read) return;
                        var message = new string(input, 0, read.Result);
                        if (!message.EndsWith("\n")) return;
                        var result = await dispatch(Files.Decode<Command>(message));
                        close = result.state == "exiting";
                        await writer.WriteLineAsync(Files.Json(result));
                    }
                }
                catch (Exception error) when (error is IOException || error is ArgumentException ||
                    error is ObjectDisposedException || error is InvalidOperationException) { }
                finally { if (close) finish(); }
            }
        }

        public void Dispose()
        {
            shutdown.Cancel();
            listener?.Dispose();
            shutdown.Dispose();
        }
    }
}
