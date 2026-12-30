using Feedboard.Services;

internal static class RefreshIntervalTests
{
    internal static async Task RunAsync()
    {
        if (!AppSettingsStore.SupportedRefreshIntervals.SequenceEqual(new[] { 30, 60, 120, 240 }) ||
            new AppSettings().RefreshIntervalMinutes != 30)
            throw new InvalidOperationException("Unexpected refresh options.");

        var root = Path.Combine(Path.GetTempPath(), $"feedboard-refresh-{Guid.NewGuid():N}");
        Directory.CreateDirectory(root);
        try
        {
            var path = Path.Combine(root, "settings.json");
            var store = new AppSettingsStore(path);
            foreach (var old in new[] { 5, 15 })
            {
                await File.WriteAllTextAsync(path, $$"""{"refreshIntervalMinutes":{{old}}}""");
                if ((await store.LoadAsync()).RefreshIntervalMinutes != 30 ||
                    FeedboardBackup.Import(FeedboardBackup.Export([], new AppSettings(old))).Settings.RefreshIntervalMinutes != 30)
                    throw new InvalidOperationException("Legacy refresh interval was not migrated.");
            }

            foreach (var minutes in AppSettingsStore.SupportedRefreshIntervals)
            {
                await store.SetRefreshIntervalAsync(minutes);
                if ((await store.LoadAsync()).RefreshIntervalMinutes != minutes ||
                    FeedboardBackup.Import(FeedboardBackup.Export([], new AppSettings(minutes))).Settings.RefreshIntervalMinutes != minutes)
                    throw new InvalidOperationException("Refresh interval did not round-trip.");
            }
        }
        finally { Directory.Delete(root, recursive: true); }
    }
}
