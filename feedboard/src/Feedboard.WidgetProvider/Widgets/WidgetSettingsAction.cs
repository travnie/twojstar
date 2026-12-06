using System.Text.Json.Nodes;

namespace Feedboard.Widgets;

public static class WidgetSettingsAction
{
    internal const string Protocol = "trvny-feedboard:settings";

    // Widget host may reject direct custom-scheme navigation. Forward the action to the provider.
    public static JsonObject Open(string title) => new()
    {
        ["type"] = "Action.Execute",
        ["title"] = title,
        ["tooltip"] = "Open Feedboard Settings",
        ["verb"] = "settings",
        ["fallback"] = new JsonObject
        {
            ["type"] = "Action.OpenUrl",
            ["title"] = title,
            ["url"] = Protocol
        }
    };
}
