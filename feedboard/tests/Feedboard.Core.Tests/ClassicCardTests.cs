using Feedboard.Models;
using Microsoft.Windows.Widgets;
using System.Text.Json;

namespace Feedboard.Widgets;

internal static class ClassicCardTests
{
    internal static void Run()
    {
        var now = DateTimeOffset.UtcNow;
        var articles = Enumerable.Range(1, 12).Select(i => new FeedArticle(
            $"id-{i}", "Feed", $"Article {i}", $"https://example.test/{i}", "Summary",
            now.AddMinutes(-i), null, null)).ToArray();
        foreach (var (size, collapsed, expanded) in new[]
        {
            (WidgetSize.Small, 3, 1),
            (WidgetSize.Medium, 5, 3),
            (WidgetSize.Large, 8, 5)
        })
        {
            foreach (var hasErrors in new[] { false, true })
            {
                var errors = hasErrors ? new[] { "Offline" } : Array.Empty<string>();
                foreach (var showDetails in new[] { false, true })
                {
                    var state = new WidgetState { ExpandedArticleId = showDetails ? "id-1" : null };
                    using var card = JsonDocument.Parse(WidgetCardRenderer.Render(
                        articles, errors, 12, state, now, size));
                    var body = card.RootElement.GetProperty("body");
                    var rows = body.EnumerateArray().Where(x => x.TryGetProperty("selectAction", out _)).ToArray();
                    var reserve = hasErrors && (size != WidgetSize.Medium || showDetails) ? 1 : 0;
                    var expected = Math.Max(1, (showDetails ? expanded : collapsed) - reserve);
                    if (rows.Length != expected)
                        throw new InvalidOperationException($"Unexpected row budget: {size}, expanded={showDetails}, errors={hasErrors}");
                    if (showDetails && rows[0].GetProperty("selectAction").GetProperty("verb").GetString() != "open:id-1")
                        throw new InvalidOperationException("Expanded article must remain first.");
                    if (hasErrors && body[body.GetArrayLength() - 1].GetProperty("type").GetString() != "TextBlock")
                        throw new InvalidOperationException("Retry footer missing.");
                }
            }
        }
    }
}
