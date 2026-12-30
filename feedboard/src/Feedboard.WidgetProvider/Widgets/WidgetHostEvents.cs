using System.Text.Json;

namespace Feedboard.Widgets;

public static class WidgetHostEvents
{
    // Local lifecycle only. No analytics collection or export.
    public static bool IsRenderFailure(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("errorKind", out var kind) || kind.ValueKind != JsonValueKind.String)
                return false;

            return kind.GetString() switch
            {
                "cardCreationFailed" => true,
                "cardValidation" => root.TryGetProperty("didRenderCard", out var rendered) &&
                    rendered.ValueKind == JsonValueKind.False,
                _ => false
            };
        }
        catch (JsonException)
        {
            return false;
        }
    }

    public static bool IsCustomizationExit(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            return root.ValueKind == JsonValueKind.Object &&
                root.TryGetProperty("eventKind", out var kind) &&
                kind.ValueKind == JsonValueKind.String && kind.GetString() == "interaction" &&
                root.TryGetProperty("interactionKind", out var interaction) &&
                interaction.ValueKind == JsonValueKind.String && interaction.GetString() == "exitCustomization";
        }
        catch (JsonException)
        {
            return false;
        }
    }
}
// The Widgets Board switches surfaces with a quick Deactivate/Activate pair
// immediately after requesting native customization. Treat one such pair as a handoff.
internal sealed class CustomizationHandoff
{
    private static readonly TimeSpan Window = TimeSpan.FromSeconds(2);
    private long? _startedAt;
    private bool _deactivated;

    internal void Begin(long now)
    {
        _startedAt = now;
        _deactivated = false;
    }

    internal bool PreserveOnDeactivate(long now)
    {
        if (_startedAt is not long started || _deactivated || System.Diagnostics.Stopwatch.GetElapsedTime(started, now) > Window)
        {
            Clear();
            return false;
        }
        _deactivated = true;
        return true;
    }

    // True when a previously deactivated handoff has expired (board closed).
    internal bool ExpiredOnActivate(long now)
    {
        if (!_deactivated) return false;
        var expired = _startedAt is long started && System.Diagnostics.Stopwatch.GetElapsedTime(started, now) > Window;
        Clear();
        return expired;
    }

    internal void Clear()
    {
        _startedAt = null;
        _deactivated = false;
    }
}
