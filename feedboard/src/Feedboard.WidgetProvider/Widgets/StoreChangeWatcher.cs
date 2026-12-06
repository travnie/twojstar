namespace Feedboard.Widgets;

internal static class StoreChangeWatcher
{
    // Poll two file stamps rather than depend on filesystem notifications surviving host restarts.
    // No directory creation or data mutation. The normal store refresh remains authoritative.
    internal static Timer Start(Action changed)
    {
        var gate = new object();
        (DateTime Feeds, DateTime Settings)? previous = null;
        var errorReported = false;
        void Check()
        {
            if (!Monitor.TryEnter(gate)) return;
            try
            {
                var directory = Path.Combine(Windows.Storage.UserDataPaths.GetDefault().LocalAppData, "Feedboard");
                var current = (File.GetLastWriteTimeUtc(Path.Combine(directory, "feeds.json")),
                    File.GetLastWriteTimeUtc(Path.Combine(directory, "settings.json")));
                if (previous != current)
                {
                    if (previous is not null) changed();
                    previous = current;
                }
                errorReported = false;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
            {
                if (!errorReported) HostDiagnostics.Write("store.watch.error", detail: HostDiagnostics.Error(ex));
                errorReported = true;
            }
            finally
            {
                Monitor.Exit(gate);
            }
        }

        Check();
        return new Timer(_ => Check(), null, TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(5));
    }
}
