using Feedboard.Models;
using Microsoft.Windows.Widgets;
using System.Diagnostics;
using System.Text.Json;

namespace Feedboard.Widgets;

internal static class SlideshowTests
{
    internal static void Run()
    {
        VerifyCustomizationHandoff();
        var now = DateTimeOffset.UtcNow;
        var state = new WidgetState { SlideshowEnabled = true, SlideshowSeconds = 20 };
        var articles = new[]
        {
            new FeedArticle("a", "Feed", "First", "https://example.test/a", "First summary", now, null, null),
            new FeedArticle("b", "Feed", "Second", "https://example.test/b", "Second summary", now.AddMinutes(-1), null, null)
        };
        var slides = Slideshow.Order(articles, state);
        if (Slideshow.Move(slides, "a", -1) != "b" || Slideshow.Move(slides, "b", 1) != "a" ||
            Slideshow.Move([], "a", 1) != null ||
            Slideshow.NextInterval(30) != 5 || Slideshow.NormalizeSeconds(-1) != 10)
            throw new InvalidOperationException("Slide navigation or interval cycle failed.");
        if (Slideshow.Order(articles, state with { ReadArticleIds = ["a"] })[0].Id != "b" ||
            state.ReadArticleIds is not null)
            throw new InvalidOperationException("Slideshow must prioritize unread without changing read state.");

        using var classic = JsonDocument.Parse(WidgetCardRenderer.Render(articles, [], 1, state, now, "b"));
        var body = classic.RootElement.GetProperty("body");
        foreach (var size in new[] { WidgetSize.Small, WidgetSize.Medium, WidgetSize.Large })
        {
            var selector = size switch
            {
                WidgetSize.Small => "${!$host.isSettingsPayload && $host.widgetSize==\"small\"}",
                WidgetSize.Large => "${!$host.isSettingsPayload && $host.widgetSize==\"large\"}",
                _ => "${!$host.isSettingsPayload && $host.widgetSize!=\"small\" && $host.widgetSize!=\"large\"}"
            };
            var visible = body.EnumerateArray().Where(item => item.GetProperty("$when").GetString() == selector).ToArray();
            if (visible.Count(item => item.TryGetProperty("selectAction", out _)) != 1 ||
                visible[0].GetProperty("selectAction").GetProperty("verb").GetString() != "expand:b" ||
                !visible.Any(item => item.TryGetProperty("actions", out var actions) &&
                    new[] { "slide:prev", "slide:pause", "slide:next" }.All(verb =>
                        actions.EnumerateArray().Any(action => action.GetProperty("verb").GetString() == verb))))
                throw new InvalidOperationException("Classic slideshow must render one selected slide with navigation.");
        }
        using var expanded = JsonDocument.Parse(WidgetCardRenderer.Render(articles, [], 1,
            state with { ExpandedArticleId = "a" }, now, "b"));
        if (!expanded.RootElement.GetProperty("body").EnumerateArray().Any(item =>
            item.TryGetProperty("selectAction", out var action) && action.GetProperty("verb").GetString() == "open:a") ||
            expanded.RootElement.GetRawText().Contains("\"verb\":\"slide:", StringComparison.Ordinal) ||
            !expanded.RootElement.GetProperty("body").EnumerateArray().Any(item =>
                item.TryGetProperty("$when", out var condition) && condition.GetString()!.Contains("==\"small\"") &&
                item.TryGetProperty("items", out var items) && items.GetArrayLength() > 1 &&
                items[1].GetProperty("text").GetString() == "First summary"))
            throw new InvalidOperationException("Expanded slide must stay fixed until collapsed.");
        using var web = JsonDocument.Parse(WidgetWebRenderer.Render(articles, [], 1, state with { SlideshowPaused = true }, now, slideshowArticleId: "b"));
        if (!web.RootElement.GetProperty("slideshow").GetBoolean() ||
            !web.RootElement.GetProperty("slideshowPaused").GetBoolean() ||
            web.RootElement.GetProperty("slideId").GetString() != "b" ||
            web.RootElement.GetProperty("slideshowSeconds").GetInt32() != 20 ||
            web.RootElement.GetProperty("articles")[1].GetProperty("summary").GetString() != "Second summary")
            throw new InvalidOperationException("Web slideshow settings or preview missing.");

        var unicode = articles[0] with { Summary = new string('x', 499) + "😀" };
        using var unicodeSnapshot = JsonDocument.Parse(WidgetWebRenderer.Render([unicode], [], 1, state, now));
        if (unicodeSnapshot.RootElement.GetProperty("articles")[0].GetProperty("summary").GetString() != new string('x', 499))
            throw new InvalidOperationException("Slide preview truncated an emoji surrogate pair.");

        using var customization = JsonDocument.Parse(WidgetCustomizationRenderer.Render([], state, 0, false, false, 3, false));
        var actions = customization.RootElement.GetProperty("body").EnumerateArray()
            .Where(item => item.TryGetProperty("actions", out _))
            .SelectMany(item => item.GetProperty("actions").EnumerateArray()).ToArray();
        if (!actions.Any(action => action.TryGetProperty("verb", out var verb) && verb.GetString() == "customize:slideshow") ||
            !actions.Any(action => action.TryGetProperty("verb", out var verb) && verb.GetString() == "customize:slide-interval"))
            throw new InvalidOperationException("Slideshow controls must be available on classic hosts.");
    }

    private static void VerifyCustomizationHandoff()
    {
        var handoff = new CustomizationHandoff();
        var now = Stopwatch.GetTimestamp();
        handoff.Begin(now);
        if (!handoff.PreserveOnDeactivate(now + Stopwatch.Frequency / 100) ||
            handoff.ExpiredOnActivate(now + Stopwatch.Frequency / 50) ||
            handoff.PreserveOnDeactivate(now + Stopwatch.Frequency / 10))
            throw new InvalidOperationException("Native customization handoff must survive only its initial bounce.");
        handoff.Begin(now);
        if (!handoff.PreserveOnDeactivate(now + Stopwatch.Frequency / 10) ||
            !handoff.ExpiredOnActivate(now + 3 * Stopwatch.Frequency))
            throw new InvalidOperationException("A board reopening later must reset stale customization.");
        handoff.Begin(now);
        if (handoff.ExpiredOnActivate(now + Stopwatch.Frequency / 10) ||
            handoff.PreserveOnDeactivate(now + Stopwatch.Frequency / 5))
            throw new InvalidOperationException("Activation without a preceding deactivation must disarm the handoff.");
        handoff.Begin(now);
        handoff.Clear();
        if (handoff.PreserveOnDeactivate(now))
            throw new InvalidOperationException("Explicit customization exit must cancel a pending handoff.");
    }
}
