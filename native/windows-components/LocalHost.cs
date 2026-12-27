using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Raylane.Components
{
    internal sealed class Owner
    {
        public string key { get; set; }
        public string install { get; set; }
        public string session { get; set; }
        public int pid { get; set; }
        public long created { get; set; }
        public int port { get; set; }
        public string environment { get; set; }
    }

    internal class Status
    {
        public int pid { get; set; }
        public string ownerId { get; set; }
        public string environmentId { get; set; }
        public string serverVersion { get; set; }
        public int orchestrationProtocolVersion { get; set; }
        public int port { get; set; }
        public string startedAt { get; set; }
        public string origin { get; set; }
        public string runtimeMode { get; set; }
        public string state { get; set; }
        public int? running { get; set; }
        public int? queued { get; set; }
        public int? approvals { get; set; }
        public int? questions { get; set; }
        public int? delegated { get; set; }
        public int? background { get; set; }
        public int? scheduled { get; set; }
        public int? terminals { get; set; }
        public int? clients { get; set; }
        public string credential { get; set; }
        public string reason { get; set; }
        [ScriptIgnore] public bool Managed => state == "ready" || state == "busy" || state == "waiting";
        [ScriptIgnore] public string Identity => pid + "|" + ownerId + "|" + startedAt + "|" + environmentId;
        public bool SameHost(Status other) => Identity == other.Identity && serverVersion == other.serverVersion &&
            origin == other.origin && port == other.port && orchestrationProtocolVersion == other.orchestrationProtocolVersion;
    }

    internal static class ControlPipe
    {
        private static byte[] Random(int count)
        {
            var bytes = new byte[count];
            using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
            return bytes;
        }
        public static string CreateKey() => Convert.ToBase64String(Random(32));

        private static string Line(StreamReader reader)
        {
            var buffer = new StringBuilder();
            while (buffer.Length <= 16384)
            {
                int next = reader.Read();
                if (next == -1) break;
                if (next == '\n') return buffer.ToString();
                buffer.Append((char)next);
            }
            throw new InvalidDataException("Invalid management response.");
        }

        public static Status Send(Owner owner, string operation)
        {
            byte[] key = Convert.FromBase64String(owner.key);
            var name = "Raylane-Host-" + Files.Digest(key);
            using (var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous,
                TokenImpersonationLevel.Identification))
            using (var hmac = new HMACSHA256(key))
            {
                pipe.Connect(1200);
                var task = Task.Run(() =>
                {
                    using (var reader = new StreamReader(pipe, Files.Utf8, false, 1024, true))
                    {
                        string nonce = Line(reader);
                        if (!Regex.IsMatch(nonce, @"^[0-9a-f]{32}\z")) throw new InvalidDataException("Invalid challenge.");
                        string client = Files.Hex(Random(16));
                        string challenge = nonce + "|" + client + "|" + operation;
                        string mac = Files.Hex(hmac.ComputeHash(Files.Utf8.GetBytes(challenge)));
                        byte[] request = Files.Utf8.GetBytes(operation + " " + client + " " + mac + "\n");
                        pipe.Write(request, 0, request.Length);
                        var parts = Line(reader).Split(' ');
                        string expected = Files.Hex(hmac.ComputeHash(Files.Utf8.GetBytes(challenge + "|" + parts[0])));
                        if (parts.Length != 2 || parts[1].Length != expected.Length ||
                            expected.Zip(parts[1], (a, b) => a ^ b).Aggregate(0, (a, b) => a | b) != 0)
                            throw new InvalidDataException("Could not verify the Server.");
                        return Files.Decode<Status>(Files.Utf8.GetString(Convert.FromBase64String(parts[0])));
                    }
                });
                if (!task.Wait(6200)) throw new TimeoutException("Server did not respond.");
                return task.Result;
            }
        }
    }

    // This class never signals a PID. Only the instance holding the bootstrap key
    // can accept a transition. The public discovery file is an additional check.
    internal sealed class LocalHost
    {
        private readonly Installation app;
        private readonly string record;
        private readonly string ownerPath;
        private readonly string portPath;
        private readonly byte[] entropy;

        public LocalHost(Installation app)
        {
            this.app = app;
            record = Path.Combine(app.ServerHome, @"userdata\server-runtime.json");
            ownerPath = Path.Combine(app.State, "owner.dpapi");
            portPath = Path.Combine(app.ServerHome, "component-port.json");
            entropy = Files.Utf8.GetBytes(app.id + "|" + app.Root.ToUpperInvariant() + "|" + app.ServerHome.ToUpperInvariant());
        }

        private Owner ReadOwner()
        {
            if (!File.Exists(ownerPath)) return null;
            Files.NoLinks(ownerPath);
            var bytes = Convert.FromBase64String(File.ReadAllText(ownerPath, Files.Utf8));
            var owner = Files.Decode<Owner>(Files.Utf8.GetString(ProtectedData.Unprotect(bytes, entropy, DataProtectionScope.CurrentUser)));
            if (owner.install != app.id || owner.pid < 1 || owner.port <= 0 || owner.port > 65535)
                throw new InvalidDataException("Unrecognized Server owner.");
            return owner;
        }
        private void SaveOwner(Owner owner) =>
            Files.Write(ownerPath, Convert.ToBase64String(ProtectedData.Protect(Files.Utf8.GetBytes(Files.Json(owner)),
                entropy, DataProtectionScope.CurrentUser)));

        private static bool Alive(int pid, long created = 0)
        {
            try
            {
                using (var process = Process.GetProcessById(pid))
                    return !process.HasExited && (created == 0 || process.StartTime.ToUniversalTime().Ticks == created);
            }
            catch (ArgumentException) { return false; }
        }

        private int LocalPort()
        {
            // Keep the saved Client origin across uninstall and reinstall. The port
            // is a preference only. It never carries ownership to a new installation.
            if (File.Exists(portPath))
            {
                var port = Files.Read<int>(portPath);
                if (port < 1 || port > 65535) throw new InvalidDataException("Invalid saved Server port.");
                return port;
            }
            var listener = new TcpListener(IPAddress.Loopback, 0);
            try { listener.Start(); return ((IPEndPoint)listener.LocalEndpoint).Port; }
            finally { listener.Stop(); }
        }

        private Status Descriptor(int port)
        {
            var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/.well-known/raylane/environment");
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            request.Timeout = 1800;
            request.ReadWriteTimeout = 1800;
            using (var response = (HttpWebResponse)request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream()))
            {
                if (response.StatusCode != HttpStatusCode.OK) throw new InvalidDataException("Server is not ready.");
                var text = new char[65536];
                var size = reader.ReadBlock(text, 0, text.Length);
                if (size == text.Length) throw new InvalidDataException("Unexpected environment descriptor.");
                return Files.Decode<Status>(new string(text, 0, size));
            }
        }

        private Status Verify(Owner owner, Status current)
        {
            if (current.pid != owner.pid || current.port != owner.port ||
                current.origin != "http://127.0.0.1:" + owner.port || current.runtimeMode != "standalone" ||
                current.orchestrationProtocolVersion != app.server.protocol || string.IsNullOrEmpty(current.ownerId) ||
                string.IsNullOrEmpty(current.environmentId) || current.serverVersion != app.server.version ||
                (owner.environment != null && current.environmentId != owner.environment) ||
                !Alive(owner.pid, owner.created)) throw new InvalidDataException("Server ownership or protocol changed.");
            var proof = ControlPipe.Send(owner, "status");
            if (!proof.SameHost(current)) throw new InvalidDataException("Discovery record does not match the running Server.");
            var descriptor = Descriptor(owner.port);
            if (descriptor.environmentId != current.environmentId || descriptor.serverVersion != current.serverVersion ||
                descriptor.orchestrationProtocolVersion != app.server.protocol || descriptor.runtimeMode != "standalone")
                throw new InvalidDataException("Incompatible environment descriptor.");
            return proof;
        }

        public Status Snapshot()
        {
            try
            {
                Files.NoLinks(record);
                var owner = ReadOwner();
                var current = File.Exists(record) ? Files.Read<Status>(record) : null;
                if (current == null || !Alive(current.pid))
                {
                    if (owner != null && Alive(owner.pid, owner.created))
                        return new Status { state = "starting" };
                    return new Status { state = "stopped" };
                }
                if (owner == null || current.pid != owner.pid || !Alive(owner.pid, owner.created))
                    return new Status { state = "external", reason = "Another process owns this home. Connect manually." };
                return Verify(owner, current);
            }
            catch (Exception)
            {
                return new Status { state = "unknown", reason = "Cannot verify Server identity or activity. Check its log and retry." };
            }
        }

        public Status Request(Status expected, string operation, string session = null)
        {
            var owner = ReadOwner();
            if (session != null && (session.Length != 32 || owner?.session != session))
                throw new InvalidOperationException("This Client did not start the current Server.");
            if (owner == null || !expected.Managed || !Verify(owner, Files.Read<Status>(record)).SameHost(expected))
                throw new InvalidOperationException("The running Server changed. Check its status again.");
            var result = ControlPipe.Send(owner, operation);
            if (!result.SameHost(expected)) throw new InvalidOperationException("The server identity changed.");
            if (operation == "pair" && string.IsNullOrEmpty(result.credential))
                throw new InvalidOperationException("Use a manual pairing link.");
            return result;
        }

        public bool StartedBy(string session)
        {
            if (string.IsNullOrEmpty(session) || session.Length != 32) return false;
            var owner = ReadOwner();
            return owner?.session == session && Alive(owner.pid, owner.created);
        }

        public Status Start(string session)
        {
            using (new Lease(app.ServerHome + "|start"))
            {
                var before = Snapshot();
                if (before.state != "stopped") return before;
                Files.NoLinks(app.ServerHome);
                Directory.CreateDirectory(app.ServerHome);
                // The standalone CLI can also have used this home since setup last ran.
                ServerCompatibility.Preflight(app, false);
                var old = ReadOwner();
                var owner = new Owner { install = app.id, key = ControlPipe.CreateKey(), session = session,
                    environment = old?.environment, port = old?.port ?? LocalPort() };
                var dir = Path.GetDirectoryName(app.Manager);
                var node = Files.Required(dir, @"runtime\node.exe");
                var script = Files.Required(dir, @"server\bin.mjs");
                var info = Files.StartInfo(node, Files.Quote(script) + " serve --no-browser --host 127.0.0.1 --port " +
                    owner.port + " --base-dir " + Files.Quote(app.ServerHome));
                info.WorkingDirectory = app.ServerHome;
                info.RedirectStandardInput = true;
                info.EnvironmentVariables["RAYLANE_HOME"] = app.ServerHome;
                info.EnvironmentVariables["RAYLANE_COMPONENT_MANAGER"] = "1";
                info.EnvironmentVariables["PATH"] = Path.GetDirectoryName(node) + ";" + info.EnvironmentVariables["PATH"];
                foreach (var variable in new[] { "RAYLANE_CLIENT_SESSION", "NODE_OPTIONS", "NODE_PATH", "ELECTRON_RUN_AS_NODE" })
                    info.EnvironmentVariables.Remove(variable);
                using (var child = Process.Start(info))
                using (var input = child.StandardInput)
                {
                    owner.pid = child.Id;
                    owner.created = child.StartTime.ToUniversalTime().Ticks;
                    SaveOwner(owner);
                    input.WriteLine(owner.key);
                }
                return new Status { state = "starting" };
            }
        }

        public Status WaitReady()
        {
            var deadline = Stopwatch.StartNew();
            do
            {
                var value = Snapshot();
                if (value.Managed)
                {
                    var owner = ReadOwner();
                    if (owner.environment == null)
                    {
                        owner.environment = value.environmentId;
                        SaveOwner(owner);
                    }
                    if (!File.Exists(portPath)) Files.Write(portPath, Files.Json(owner.port));
                    return value;
                }
                if (value.state == "external") return value;
                if (value.state == "stopped") break;
                Thread.Sleep(180);
            } while (deadline.Elapsed.TotalSeconds < 65);
            throw new IOException("Server failed to start or could not be verified. Check the port and Server log.");
        }

        public void WaitReleased(Status expected)
        {
            var owner = ReadOwner();
            if (owner == null || expected.pid != owner.pid) throw new InvalidOperationException("Server ownership changed.");
            // Provider shutdown and the SQLite checkpoint can outlast the HTTP listener.
            // Require both the original process and its ownership record to be gone.
            var deadline = Stopwatch.StartNew();
            do
            {
                if (!Alive(owner.pid, owner.created) && !File.Exists(record)) return;
                Thread.Sleep(150);
            } while (deadline.Elapsed.TotalSeconds < 60);
            throw new TimeoutException("Server did not release its home. No process was terminated.");
        }
    }
}
