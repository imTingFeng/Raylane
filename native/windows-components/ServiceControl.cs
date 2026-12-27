using System;
using System.IO;
using System.Threading.Tasks;

namespace Raylane.Components
{
    internal enum Decision { Cancel, Finish, Interrupt }

    internal sealed class ServiceControl
    {
        private readonly LocalHost host;
        private readonly Func<Status, Decision> ask;
        private readonly Installation app;
        public Status Current { get; private set; } = new Status { state = "starting" };
        private string next;
        private Status waiting;
        public bool Active { get; private set; }
        private TaskCompletionSource<bool> completed;
        public bool Waiting => waiting != null;

        public ServiceControl(Installation app, Func<Status, Decision> ask)
        {
            this.app = app;
            this.ask = ask;
            host = new LocalHost(app);
        }

        private async Task<Status> Start(string session)
        {
            Current = new Status { state = "starting" };
            try
            {
                var result = await Task.Run(() => host.Start(session));
                if (result.state == "starting") result = await Task.Run(host.WaitReady);
                return result;
            }
            catch (Exception error) when (app.previousServer != null)
            {
                return new Status {
                    state = "failed",
                    reason = UI.T(error.GetBaseException().Message) + "\n" +
                        UI.T("Check the upgrade logs before rollback. Restore only a matching database backup.") +
                        "\n" + Path.Combine(app.State, "backups")
                };
            }
        }

        private void ClearWait()
        {
            next = null;
            waiting = null;
        }

        private async Task<Status> CompleteStop(Status result, string action)
        {
            if (result.state == "waiting")
            {
                waiting = result;
                next = action;
                return result;
            }
            ClearWait();
            if (result.state != "stopping") return result;
            Current = result;
            await Task.Run(() => host.WaitReleased(result));
            if (action == "restart") return await Start(null);
            return new Status { state = action == "exit" || action == "maintain" ? "exiting" : "stopped" };
        }

        private async Task<Status> Execute(string action, string session)
        {
            if (action == "tick" && Waiting)
            {
                var poll = await Task.Run(() => host.Request(waiting, "poll"));
                return await CompleteStop(poll, next);
            }
            var current = await Task.Run(host.Snapshot);
            if (action == "tick")
                return Current.state == "failed" && current.state == "stopped" ? Current : current;
            if (action == "start" || action == "open")
                return current.state == "stopped" || current.state == "starting" ? await Start(session) : current;
            if (action == "cancel")
            {
                if (current.state != "waiting") { ClearWait(); return current; }
                var cancelled = await Task.Run(() => host.Request(current, "cancel"));
                ClearWait();
                return cancelled;
            }
            if (action == "on-quit")
            {
                if (!app.Options().stopOnQuit || !host.StartedBy(session)) return current;
                action = "stop";
            }
            else session = null;
            if (action != "stop" && action != "restart" && action != "exit" && action != "maintain")
                throw new InvalidOperationException("Unknown Server action.");
            if (current.state == "stopped" || current.state == "external" && action == "exit")
            {
                if (action == "restart") return await Start(null);
                return action == "exit" || action == "maintain" ? new Status { state = "exiting" } : current;
            }
            if (Waiting || !current.Managed) return current;
            var result = await Task.Run(() => host.Request(current, "stop", session));
            if (result.state == "busy" || result.state == "waiting")
            {
                switch (ask(result))
                {
                    case Decision.Cancel:
                        return result;
                    case Decision.Finish:
                        result = await Task.Run(() => host.Request(current, "defer", session));
                        break;
                    case Decision.Interrupt:
                        result = await Task.Run(() => host.Request(current, "interrupt", session));
                        break;
                }
            }
            return await CompleteStop(result, action);
        }

        public async Task<Status> Run(string action, string session = null)
        {
            if (action == "status" || (Active && action == "tick")) return Current;
            while (Active) await completed.Task;
            Active = true;
            completed = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            try { return Current = await Execute(action, session); }
            catch (Exception error)
            {
                ClearWait();
                return Current = new Status {state = "failed", reason = error.GetBaseException().Message};
            }
            finally { Active = false; completed.SetResult(true); }
        }

        public static string IssuePairing(Installation app, Func<Status,bool> consent, out Status status)
        {
            var host = new LocalHost(app);
            status = host.Snapshot();
            if (!status.Managed || status.state == "waiting") throw new IOException("Server is not ready.");
            if (!consent(status)) return null;
            var response = host.Request(status, "pair");
            return response.origin + "/#token=" + Uri.EscapeDataString(response.credential);
        }
    }
}
