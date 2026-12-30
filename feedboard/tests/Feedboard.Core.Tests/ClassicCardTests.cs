using Feedboard.Models;
using Microsoft.Windows.Widgets;
using System.Text.Json;

namespace Feedboard.Widgets;

internal static class ClassicCardTests
{
    internal static void Run()
    {
        SlideshowTests.Run();
        var now = DateTimeOffset.UtcNow;
        var articles = Enumerable.Range(1, 12).Select(i => new FeedArticle(
            $"id-{i}", "Feed", $"Article {i}", $"https://example.test/{i}", "Summary",
            now.AddMinutes(-i), "https://example.test/favicon.png", "https://example.test/photo.png")).ToArray();
        foreach (var (size, collapsed, collapsedWithErrors, expanded, expandedWithErrors) in new[]
        {
            (WidgetSize.Small, 2, 2, 1, 1),
            (WidgetSize.Medium, 8, 8, 5, 5),
            (WidgetSize.Large, 9, 8, 6, 5)
        })
        {
            foreach (var hasErrors in new[] { false, true })
            {
                var errors = hasErrors ? new[] { "Offline" } : Array.Empty<string>();
                foreach (var showDetails in new[] { false, true })
                {
                    var state = new WidgetState { ExpandedArticleId = showDetails ? "id-1" : null };
                    using var card = JsonDocument.Parse(WidgetCardRenderer.Render(
                        articles, errors, 12, state, now));
                    var all = card.RootElement.GetProperty("body");
                    if (all[1].GetProperty("$when").GetString() != "${$host.isSettingsPayload}" ||
                        all[1].GetProperty("actions")[0].GetProperty("verb").GetString() != "settings" ||
                        all[1].GetProperty("actions")[0].GetProperty("$when").GetString() != "${$host.isUserContextAuthenticated}" ||
                        all[1].GetProperty("actions")[1].GetProperty("$when").GetString() != "${!$host.isUserContextAuthenticated}" ||
                        all[1].GetProperty("actions")[1].GetProperty("url").GetString() != "trvny-feedboard:settings")
                        throw new InvalidOperationException("Native settings fallback missing.");
                    var condition = size switch
                    {
                        WidgetSize.Small => "${!$host.isSettingsPayload && $host.widgetSize==\"small\"}",
                        WidgetSize.Large => "${!$host.isSettingsPayload && $host.widgetSize==\"large\"}",
                        _ => "${!$host.isSettingsPayload && $host.widgetSize!=\"small\" && $host.widgetSize!=\"large\"}"
                    };
                    var body = all.EnumerateArray().Where(x =>
                        x.TryGetProperty("$when", out var when) && when.GetString() == condition).ToArray();
                    var rows = body.Where(x => x.TryGetProperty("selectAction", out _)).ToArray();
                    var expected = showDetails
                        ? (hasErrors ? expandedWithErrors : expanded)
                        : (hasErrors ? collapsedWithErrors : collapsed);
                    if (rows.Length != expected)
                        throw new InvalidOperationException($"Unexpected row budget: {size}, expanded={showDetails}, errors={hasErrors}");
                    var firstImage = rows[0].GetProperty("items")[0].GetProperty("columns")[0].GetProperty("items")[0];
                    var expectedImage = size == WidgetSize.Large ? "https://example.test/photo.png" : "https://example.test/favicon.png";
                    if (firstImage.GetProperty("url").GetString() != expectedImage)
                        throw new InvalidOperationException($"Unexpected image policy: {size}");
                    if (showDetails && rows[0].GetProperty("selectAction").GetProperty("verb").GetString() != "open:id-1")
                        throw new InvalidOperationException("Expanded article must remain first.");
                    var expectedSummaryLines = size switch
                    {
                        WidgetSize.Small => 1,
                        WidgetSize.Large => 4,
                        _ => 3
                    };
                    var firstItems = rows[0].GetProperty("items");
                    if (showDetails && (firstItems.GetArrayLength() != 2 ||
                        firstItems[1].GetProperty("maxLines").GetInt32() != expectedSummaryLines))
                        throw new InvalidOperationException($"Unexpected expanded summary budget: {size}");
                    if (!showDetails && firstItems.GetArrayLength() != 1)
                        throw new InvalidOperationException($"Unexpected collapsed summary: {size}");
                    if (hasErrors && size == WidgetSize.Large && body[^1].GetProperty("type").GetString() != "TextBlock")
                        throw new InvalidOperationException("Retry footer missing.");
                }
            }
        }
    }
}
