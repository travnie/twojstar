using System.Text.Json.Nodes;

namespace Feedboard.Widgets;

public static class WidgetSettingsAction
{
    internal const string Protocol = "trvny-feedboard:settings";

    public static JsonArray ForHost(string title)
    {
        var actions = new JsonArray();
        AppendTo(actions, title);
        return actions;
    }

    public static void AppendTo(JsonArray actions, string title, bool customize = false)
    {
        actions.Add(new JsonObject
        {
            ["type"] = "Action.Execute",
            ["title"] = title,
            ["tooltip"] = customize ? "Customize Feedboard" : "Open Feedboard Settings",
            ["verb"] = customize ? "customize:open" : "settings",
            ["$when"] = "${$host.isUserContextAuthenticated}",
            ["fallback"] = OpenUrl(customize ? "Settings" : title)
        });
        var direct = OpenUrl(customize ? "Settings" : title);
        direct["$when"] = "${!$host.isUserContextAuthenticated}";
        actions.Add(direct);
    }

    private static JsonObject OpenUrl(string title) => new()
    {
        ["type"] = "Action.OpenUrl",
        ["title"] = title,
        ["url"] = Protocol,
        ["tooltip"] = "Open Feedboard Settings"
    };
}
