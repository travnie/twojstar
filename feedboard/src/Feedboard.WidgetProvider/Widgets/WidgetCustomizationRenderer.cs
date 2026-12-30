using Feedboard.Models;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Feedboard.Widgets;

public static class WidgetCustomizationRenderer
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static string Render(
        IReadOnlyList<FeedSource> sources, WidgetState state, int requestedPage,
        bool isLoading, bool loadFailed, int pageSize, bool choosingFeeds)
    {
        var body = new JsonArray();
        if (!choosingFeeds)
        {
            var headerActions = WidgetSettingsAction.ForHost("Settings");
            headerActions.Add(Execute("customize:done", "Done"));
            if (state.UseWebWidget)
                headerActions.Add(Execute("customize:mode", WebLayouts.Label(state.WebLayout),
                    $"Current layout: {WebLayouts.Label(state.WebLayout)}. Switch to {WebLayouts.Label(WebLayouts.Next(state.WebLayout))}."));
            body.Add(ActionSet(headerActions));
            var web = Execute("customize:web", state.UseWebWidget ? "Classic" : "Web (EEA)",
                state.UseWebWidget ? "Use classic layout" : "Try web layout (EEA)");
            if (!state.UseWebWidget) web["$when"] = "${$host.isWebSupported}";
            var controls = new JsonArray { Execute("customize:feeds", "Feeds"), web };
            if (state.UseWebWidget)
                controls.Add(Execute("customize:web-images", state.WebImages ? "− Images" : "+ Images",
                    state.WebImages ? "Disable remote web images" : "Enable HTTPS images; may contact publishers or local network hosts"));
            body.Add(ActionSet(controls));
            var presentation = new JsonArray
            {
                Execute("customize:slideshow", state.SlideshowEnabled ? "Slideshow: on" : "Slideshow: off",
                    "Switch between headline list and slideshow")
            };
            if (state.SlideshowEnabled)
                presentation.Add(Execute("customize:slide-interval", $"{Slideshow.NormalizeSeconds(state.SlideshowSeconds)} s",
                    "Change slideshow rotation interval"));
            body.Add(ActionSet(presentation));
            if (state.UseWebWidget) AddStatus(body, "Remote images may contact external or local network hosts.");
        }
        else
        {
            var controls = new JsonArray { Execute("customize:overview", "Back") };
            if (!isLoading && !loadFailed && sources.Count > 0)
                controls.Add(Execute("customize:all", "All feeds"));
            body.Add(ActionSet(controls));

            if (isLoading) AddStatus(body, "Loading feeds...");
            else if (loadFailed) AddStatus(body, "Could not load feeds. Reopen customization.");
            else if (sources.Count == 0) AddStatus(body, "No enabled feeds. Use Settings.");
            else
            {
                var selectedValues = state.SelectedFeedIds ?? state.SelectedFeedUrls?.Select(FeedIdentity.FromUrl).ToList();
                var selected = selectedValues is null ? null : new HashSet<string>(selectedValues, StringComparer.Ordinal);
                pageSize = Math.Max(1, pageSize);
                var totalPages = Math.Max(1, (sources.Count + pageSize - 1) / pageSize);
                var page = Math.Clamp(requestedPage, 0, totalPages - 1);
                var first = page * pageSize;
                var last = Math.Min(first + pageSize, sources.Count);
                var navigation = new JsonArray();
                if (page > 0) navigation.Add(Execute("customize:page:prev", "←", "Previous feeds"));
                if (page + 1 < totalPages) navigation.Add(Execute("customize:page:next", "→", "Next feeds"));
                if (navigation.Count > 0) body.Add(ActionSet(navigation));
                AddStatus(body, $"Feeds {first + 1}-{last} of {sources.Count}");
                for (var index = first; index < last; index++)
                {
                    var source = sources[index];
                    body.Add(FeedRow(source, selected is null || selected.Contains(source.StableId), pageSize > 1 ? 2 : 1));
                }
            }
        }

        return new JsonObject
        {
            ["type"] = "AdaptiveCard",
            ["$schema"] = "https://adaptivecards.io/schemas/adaptive-card.json",
            ["version"] = "1.6",
            ["body"] = body
        }.ToJsonString(JsonOptions);
    }

    private static JsonObject FeedRow(FeedSource source, bool isSelected, int maxLines) => new()
    {
        ["type"] = "Container",
        ["spacing"] = "Small",
        ["selectAction"] = Execute($"customize:toggle:{source.StableId}",
            $"{(isSelected ? "Disable" : "Enable")} {source.Title ?? source.Url}", source.Title ?? source.Url),
        ["items"] = new JsonArray
        {
            new JsonObject
            {
                ["type"] = "TextBlock",
                ["text"] = $"{(isSelected ? "✓" : "○")} {source.Title ?? source.Url}",
                ["wrap"] = true,
                ["maxLines"] = maxLines
            }
        }
    };

    private static JsonObject ActionSet(JsonArray actions) => new()
    {
        ["type"] = "ActionSet",
        ["spacing"] = "Small",
        ["actions"] = actions
    };

    private static JsonObject Execute(string verb, string title, string? tooltip = null)
    {
        var action = new JsonObject
        {
            ["type"] = "Action.Execute",
            ["verb"] = verb,
            ["title"] = title
        };
        if (tooltip is not null) action["tooltip"] = tooltip;
        return action;
    }

    private static void AddStatus(JsonArray body, string text) => body.Add(new JsonObject
    {
        ["type"] = "TextBlock",
        ["text"] = text,
        ["wrap"] = true,
        ["isSubtle"] = true,
        ["spacing"] = "Small",
        ["size"] = "Small"
    });
}
