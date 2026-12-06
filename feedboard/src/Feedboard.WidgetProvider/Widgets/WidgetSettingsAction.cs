using System.Text.Json.Nodes;

namespace Feedboard.Widgets;

public static class WidgetSettingsAction
{
    // Bypass the provider action callback, including unauthenticated widget hosts.
    public static JsonObject Open(string title) => new()
    {
        ["type"] = "Action.OpenUrl",
        ["title"] = title,
        ["tooltip"] = "Open Feedboard Settings",
        ["url"] = "trvny-feedboard:settings"
    };
}
