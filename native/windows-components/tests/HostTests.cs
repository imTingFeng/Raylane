#if COMPONENT_TEST
using System;

namespace Raylane.Components
{
    internal static class HostTests
    {
        public static int Main(string[] args)
        {
            var app = Installation.Load(args[0], true);
            var host = new LocalHost(app);
            var original = host.Snapshot();
            if (!original.Managed || original.approvals != 1)
                throw new InvalidOperationException("Expected a managed Server awaiting approval.");
            // Exercise the actual deadline while the lab host intentionally keeps its lock.
            try
            {
                host.WaitReleased(original);
                throw new InvalidOperationException("The Server did not release its home.");
            }
            catch (TimeoutException) { }
            var after = host.Snapshot();
            if (!after.Managed || after.approvals != 1 || !after.SameHost(original))
                throw new InvalidOperationException("The timeout changed the active owner.");
            Console.WriteLine("The 60 second release timeout preserved the same Server and pending approval.");
            return 0;
        }
    }
}
#endif
