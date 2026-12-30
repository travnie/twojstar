using System.Security.Cryptography;
using System.Text;
using System.Threading.Channels;

namespace Feedboard.Widgets;

internal static class HostDiagnostics
{
    private const int MaxBytes = 64 * 1024;
    private static readonly Channel<string> Pending = Channel.CreateBounded<string>(
        new BoundedChannelOptions(256) { SingleReader = true, FullMode = BoundedChannelFullMode.DropOldest });

    static HostDiagnostics() => _ = Task.Run(DrainAsync);

    // Package-family LocalState for both full-trust desktop processes.
    private static string LogDirectory => Microsoft.Windows.Storage.ApplicationData.GetDefault().LocalPath;
    private static string ProviderPath => Path.Combine(LogDirectory, "widget-host.log");
    private static string SettingsPath => Path.Combine(LogDirectory, "widget-settings.log");

    // Fixed event names, typed values and sanitized action categories only.
    private static string Line(string name, string? id, string? detail)
    {
        var pin = id is null ? "-" : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id)))[..12];
        return $"{DateTimeOffset.UtcNow:O} pid={Environment.ProcessId} pin={pin} {name} {detail}\n";
    }

    internal static void Write(string name, string? id = null, string? detail = null) =>
        Pending.Writer.TryWrite(Line(name, id, detail));

    // Settings owns a separate log; write startup events before the process can exit.
    internal static void WriteSettings(string name, string? detail = null) =>
        Append(Line(name, null, detail), settings: true);

    private static async Task DrainAsync()
    {
        await foreach (var line in Pending.Reader.ReadAllAsync())
            Append(line, settings: false);
    }

    private static void Append(string line, bool settings)
    {
        try
        {
            var bytes = Encoding.UTF8.GetBytes(line);
            using var stream = new FileStream(settings ? SettingsPath : ProviderPath,
                FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.Read);
            if (stream.Length + bytes.Length > MaxBytes)
            {
                // Preserve the most recent complete lines; cap each log at 64 KiB.
                var tail = new byte[(int)Math.Min(stream.Length, MaxBytes / 2)];
                stream.Seek(-tail.Length, SeekOrigin.End);
                stream.ReadExactly(tail);
                var firstLine = Array.IndexOf(tail, (byte)'\n') + 1;
                stream.SetLength(0);
                stream.Position = 0;
                stream.Write(tail.AsSpan(firstLine));
            }
            stream.Seek(0, SeekOrigin.End);
            stream.Write(bytes);
        }
        // Best effort: diagnostics never interrupt host callbacks or Settings.
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        catch (System.Security.SecurityException) { }
        catch (System.Runtime.InteropServices.COMException) { }
        catch (InvalidOperationException) { }
    }

    internal static string Read()
    {
        try
        {
            return "Provider:\n" + ReadFile(ProviderPath) + "\nSettings:\n" + ReadFile(SettingsPath);
        }
        catch (IOException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (UnauthorizedAccessException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (System.Security.SecurityException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (System.Runtime.InteropServices.COMException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (InvalidOperationException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
    }

    private static string ReadFile(string path)
    {
        if (!File.Exists(path)) return "No events recorded.";
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    internal static string Error(Exception ex) => $"{ex.GetType().Name} hr=0x{ex.HResult:X8}";

    internal static string ActionKind(string? value) => value switch
    {
        "settings" or "refresh" or "collapse" or "classic" or "mode" or "layout" or "ready" or
        "customize:open" or "customize:slideshow" or "customize:slide-interval" or
        "slide:prev" or "slide:next" or "slide:pause" or
        "customize:done" or "customize:web" or "customize:feeds" or "customize:overview" or
        "customize:mode" or "customize:web-images" or "customize:all" or
        "customize:page:prev" or "customize:page:next" => value,
        _ when value?.StartsWith("web:ack:", StringComparison.Ordinal) == true => "web:ack",
        _ when value?.StartsWith("slide:cursor:", StringComparison.Ordinal) == true => "slide:cursor",
        _ when value?.StartsWith("expand:", StringComparison.Ordinal) == true => "expand",
        _ when value?.StartsWith("open:", StringComparison.Ordinal) == true => "open",
        _ when value?.StartsWith("customize:toggle:", StringComparison.Ordinal) == true => "customize:toggle",
        _ => "unknown"
    };
}
