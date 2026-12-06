namespace Feedboard.Widgets;

internal static class StoreChangeWatcher
{
    internal static FileSystemWatcher? Start(Action changed)
    {
        FileSystemWatcher? watcher = null;
        try
        {
            var directory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Feedboard");
            Directory.CreateDirectory(directory);
            watcher = new FileSystemWatcher(directory)
            {
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite
            };
            watcher.Filters.Add("feeds.json");
            watcher.Filters.Add("settings.json");
            watcher.Changed += (_, _) => changed();
            watcher.Created += (_, _) => changed();
            watcher.Deleted += (_, _) => changed();
            watcher.Renamed += (_, _) => changed();
            watcher.Error += (_, _) =>
            {
                HostDiagnostics.Write("store.watch.error");
                changed();
            };
            watcher.EnableRaisingEvents = true;
            return watcher;
        }
        catch (IOException ex)
        {
            watcher?.Dispose();
            HostDiagnostics.Write("store.watch.failure", detail: HostDiagnostics.Error(ex));
            return null;
        }
        catch (UnauthorizedAccessException ex)
        {
            watcher?.Dispose();
            HostDiagnostics.Write("store.watch.failure", detail: HostDiagnostics.Error(ex));
            return null;
        }
    }
}
