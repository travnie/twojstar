using System.Text.Json;

namespace Feedboard.Widgets;

public static class WidgetHostEvents
{
    // Local lifecycle only. No analytics collection or export.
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
