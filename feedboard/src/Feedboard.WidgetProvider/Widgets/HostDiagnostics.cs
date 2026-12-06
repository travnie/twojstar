using System.Security.Cryptography;
using System.Text;
using System.Threading.Channels;

namespace Feedboard.Widgets;

internal static class HostDiagnostics
{
    private const int MaxBytes = 128 * 1024;
    private static readonly Channel<string> Pending = Channel.CreateBounded<string>(
        new BoundedChannelOptions(256) { SingleReader = true, FullMode = BoundedChannelFullMode.DropOldest });

    static HostDiagnostics() => _ = Task.Run(DrainAsync);
    // Package-owned LocalState, independent of environment-provided directory values.
    private static string LogPath => Path.Combine(
        Windows.Storage.ApplicationData.Current.LocalFolder.Path, "widget-host.log");

    // Only fixed event names, typed values and sanitized action categories. Never log raw host messages or URLs.
    internal static void Write(string name, string? id = null, string? detail = null)
    {
        var pin = id is null ? "-" : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id)))[..12];
        Pending.Writer.TryWrite($"{DateTimeOffset.UtcNow:O} pid={Environment.ProcessId} pin={pin} {name} {detail}\n");
    }

    private static async Task DrainAsync()
    {
        await foreach (var line in Pending.Reader.ReadAllAsync())
        {
            try
            {
                var bytes = Encoding.UTF8.GetBytes(line);
                using var stream = new FileStream(LogPath, FileMode.OpenOrCreate, FileAccess.Write, FileShare.Read);
                // The file handle excludes other writers, including the Settings process.
                if (stream.Length + bytes.Length > MaxBytes) stream.SetLength(0);
                stream.Seek(0, SeekOrigin.End);
                stream.Write(bytes);
            }
            // Diagnostics must not interrupt host callbacks.
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            catch (System.Security.SecurityException) { }
            catch (System.Runtime.InteropServices.COMException) { }
            catch (InvalidOperationException) { }
        }
    }

    internal static string Read()
    {
        try
        {
            var path = LogPath;
            if (!File.Exists(path)) return "No widget host events recorded.";
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var reader = new StreamReader(stream);
            return reader.ReadToEnd();
        }
        catch (IOException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (UnauthorizedAccessException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (System.Security.SecurityException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (System.Runtime.InteropServices.COMException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
        catch (InvalidOperationException ex) { return $"Host diagnostics unavailable: {Error(ex)}"; }
    }

    internal static string Error(Exception ex) => $"{ex.GetType().Name} hr=0x{ex.HResult:X8}";

    internal static string ActionKind(string? value) => value switch
    {
        "settings" or "refresh" or "collapse" or "classic" or "mode" or "layout" or "ready" or
        "customize:done" or "customize:web" or "customize:feeds" or "customize:overview" or
        "customize:mode" or "customize:web-images" or "customize:all" or
        "customize:page:prev" or "customize:page:next" => value,
        _ when value?.StartsWith("web:ack:", StringComparison.Ordinal) == true => "web:ack",
        _ when value?.StartsWith("expand:", StringComparison.Ordinal) == true => "expand",
        _ when value?.StartsWith("open:", StringComparison.Ordinal) == true => "open",
        _ when value?.StartsWith("customize:toggle:", StringComparison.Ordinal) == true => "customize:toggle",
        _ => "unknown"
    };
}
