using Feedboard.Services;
using Feedboard.Models;
using Feedboard.Widgets;
using System.Text.Json;

var directory = Directory.CreateTempSubdirectory("feedboard-test-");
try
{
    var path = Path.Combine(directory.FullName, "feeds.json");
    var store = new FeedStore(path);
    const string url = "https://example.test/feed.xml";
    await store.AddAsync(url);
    var loaded = await new FeedStore(path).LoadAsync();
    if (loaded.Count != 1 || loaded[0].Url != url || !File.Exists(path))
        throw new InvalidOperationException("FeedStore did not persist to the explicit trusted path.");
}
finally
{
    directory.Delete(recursive: true);
}

var state = JsonSerializer.Deserialize<WidgetState>("{}")!;
if (state.UseWebWidget) throw new InvalidOperationException("Existing widgets must stay classic.");
var now = DateTimeOffset.UtcNow;
var articles = new[]
{
    new FeedArticle("read", "Feed", "Read", "https://example.test/1", "Summary", now, "https://example.test/icon.png", null),
    new FeedArticle("unread", "Feed", "<script>title</script>", "https://example.test/2", "Details", now.AddMinutes(-1), "https://example.test/icon.png", "file:///unsafe.png")
};
using var privateSnapshot = JsonDocument.Parse(WidgetWebRenderer.Render(articles, Array.Empty<string>(), 2, state with { UseWebWidget = true }, now));
if (privateSnapshot.RootElement.GetProperty("articles")[0].GetProperty("image").ValueKind != JsonValueKind.Null)
    throw new InvalidOperationException("Remote images must be opt-in.");
state = state with { ReadArticleIds = new[] { "read" }, UseWebWidget = true, WebImages = true };
using var snapshot = JsonDocument.Parse(WidgetWebRenderer.Render(articles, new[] { "Offline" }, 2, state, now));
var rows = snapshot.RootElement.GetProperty("articles");
if (rows[0].GetProperty("id").GetString() != "unread" ||
    rows[0].GetProperty("title").GetString() != "<script>title</script>" ||
    rows[0].GetProperty("image").GetString() != "https://example.test/icon.png" ||
    rows[0].GetProperty("thumbnail").GetBoolean() ||
    !rows[1].GetProperty("read").GetBoolean() ||
    snapshot.RootElement.GetProperty("errorCount").GetInt32() != 1 ||
    snapshot.RootElement.GetProperty("unreadCount").GetInt32() != 1)
    throw new InvalidOperationException("Web snapshot ordering or sanitization failed.");
using var expanded = JsonDocument.Parse(WidgetWebRenderer.Render(articles, Array.Empty<string>(), 2, state with { ExpandedArticleId = "read" }, now));
if (expanded.RootElement.GetProperty("articles")[0].GetProperty("summary").GetString() != "Summary")
    throw new InvalidOperationException("Expanded article summary missing.");
