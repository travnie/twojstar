using Feedboard.Services;
using Feedboard.Models;
using Feedboard.Widgets;
using System.Text.Json;

FeedDateTests.Run();
FeedXmlTests.Run();
ClassicCardTests.Run();
await RefreshIntervalTests.RunAsync();
await VerifyFirstHeadlinesAsync();
await VerifySharedRefreshBudgetAsync();
VerifyOverlappingRefreshCache();
VerifyHeadlineSelectionEquivalence();
await VerifyTitleReuseAsync();

static async Task VerifyFirstHeadlinesAsync()
{
    var fast = new FeedSource("https://example.test/fast", "Fast");
    var slow = new FeedSource("https://example.test/slow", "Slow");
    var now = DateTimeOffset.UtcNow;
    var first = new FeedArticle("first", "Fast", "First", "https://example.test/1", "", now, null, null);
    var last = new FeedArticle("last", "Slow", "Last", "https://example.test/2", "", now, null, null);
    var future = first with { Id = "future", Published = now.AddDays(1) };
    var releaseSlow = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    var previewReceived = new TaskCompletionSource<IReadOnlyList<FeedArticle>>(TaskCreationOptions.RunContinuationsAsynchronously);
    int previews = 0;
    // Exercise the production publish/enrich helper with synthetic feed results; no live HTTP.
    var load = FeedClient.LoadEnabledAsync(new[] { slow, fast }, async (source, publish, token) =>
    {
        if (source == fast)
        {
            return await FeedClient.PublishAndEnrichAsync(source, new[] { first, future }, publish,
                async (items, ct) =>
                {
                    await releaseSlow.Task.WaitAsync(ct);
                    return items;
                }, token);
        }
        await releaseSlow.Task.WaitAsync(token);
        return new[] { last };
    }, preview =>
    {
        Interlocked.Increment(ref previews);
        previewReceived.TrySetResult(preview);
    }, CancellationToken.None);
    try
    {
        var preview = await previewReceived.Task.WaitAsync(TimeSpan.FromSeconds(5));
        if (load.IsCompleted || preview.Count != 1 || preview[0].Id != first.Id)
            throw new InvalidOperationException("Cold-start preview must arrive before slow feeds and exclude future headlines.");
    }
    finally
    {
        releaseSlow.TrySetResult(true);
    }
    var final = await load.WaitAsync(TimeSpan.FromSeconds(5));
    if (previews != 1 || final.Count != 2 || final.All(x => x.Id != first.Id) ||
        final.All(x => x.Id != last.Id) || final.Any(x => x.Id == future.Id))
        throw new InvalidOperationException("Final refresh must include all completed feeds, with a single early preview.");

    var afterRejection = await FeedClient.LoadEnabledAsync(new[] { fast },
        (_, publish, _) =>
        {
            publish?.Invoke(new[] { first });
            return Task.FromResult<IReadOnlyList<FeedArticle>>(new[] { first });
        },
        _ => throw new InvalidOperationException("Rejected preview"), CancellationToken.None);
    if (afterRejection.Count != 1 || afterRejection[0].Id != first.Id)
        throw new InvalidOperationException("A rejected preview must not abort the final refresh.");
}

static void VerifyHeadlineSelectionEquivalence()
{
    var now = DateTimeOffset.UtcNow;
    var random = new Random(42);
    // Duplicate IDs, exact date/title ties, undated and scheduled items.
    var input = Enumerable.Range(0, 15000).Select(index => new FeedArticle(
        $"id-{random.Next(8000)}", new[] { "Zulu", "alpha", "Alpha", "Beta" }[random.Next(4)],
        $"Article {index}", $"https://example.test/{index}", null,
        random.Next(4) == 0 ? null : now.AddMinutes(random.Next(-20, 10)), null, null)).ToArray();
    var expected = input
        .Where(article => article.Published is not { } date || date <= now.AddMinutes(5))
        .GroupBy(article => article.Id, StringComparer.Ordinal)
        .Select(group => group.OrderByDescending(article => article.Published ?? DateTimeOffset.MinValue).First())
        .OrderByDescending(article => article.Published ?? DateTimeOffset.MinValue)
        .ThenBy(article => article.FeedTitle, StringComparer.CurrentCultureIgnoreCase)
        .Take(50).ToArray();
    var actual = FeedClient.SelectHeadlines(input, now);
    if (!actual.SequenceEqual(expected))
        throw new InvalidOperationException("Allocation-light selection changed headline order or deduplication.");
}

static async Task VerifyTitleReuseAsync()
{
    var source = new FeedSource("https://example.test/feed", "Feed");
    IReadOnlyList<FeedArticle> articles = new[] {
        new FeedArticle("id", "Feed", "Title", source.Url, null, null, null, null)
    };
    IReadOnlyList<FeedArticle>? preview = null;
    await FeedClient.PublishAndEnrichAsync(source, articles, items => preview = items, null, CancellationToken.None);
    if (!ReferenceEquals(preview, articles))
        throw new InvalidOperationException("Identical feed title should reuse the cached article list.");
    await FeedClient.PublishAndEnrichAsync(source with { Title = "Custom" }, articles,
        items => preview = items, null, CancellationToken.None);
    if (preview is null || preview[0].FeedTitle != "Custom" || articles[0].FeedTitle != "Feed")
        throw new InvalidOperationException("Custom feed title must not mutate cached articles.");
}

static async Task VerifySharedRefreshBudgetAsync()
{
    var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    int entered = 0;
    int active = 0;
    int peak = 0;
    Task<int> Queue(CancellationToken cancellationToken = default) =>
        FeedClient.RunWithRefreshSlotAsync(async token =>
        {
            Interlocked.Increment(ref entered);
            var count = Interlocked.Increment(ref active);
            int previous = 0;
            do
            {
                previous = Volatile.Read(ref peak);
            } while (count > previous && Interlocked.CompareExchange(ref peak, count, previous) != previous);
            try
            {
                await release.Task.WaitAsync(token);
                return 1;
            }
            finally { Interlocked.Decrement(ref active); }
        }, cancellationToken);

    var firstBatch = Enumerable.Range(0, 8).Select(_ => Queue()).ToArray();
    var secondBatch = Enumerable.Range(0, 8).Select(_ => Queue()).ToArray();
    using var canceled = new CancellationTokenSource();
    var waiting = Queue(canceled.Token);
    try
    {
        if (Volatile.Read(ref entered) != 8 || Volatile.Read(ref peak) != 8)
            throw new InvalidOperationException("Concurrent batches must share eight refresh slots.");
        canceled.Cancel();
        try
        {
            await waiting.WaitAsync(TimeSpan.FromSeconds(5));
            throw new InvalidOperationException("Canceled waiter entered the refresh budget.");
        }
        catch (OperationCanceledException) when (canceled.IsCancellationRequested) { }
    }
    finally { release.TrySetResult(true); }
    await Task.WhenAll(firstBatch.Concat(secondBatch)).WaitAsync(TimeSpan.FromSeconds(5));
    if (entered != 16 || peak != 8 || active != 0)
        throw new InvalidOperationException("Shared refresh slots leaked or exceeded the limit.");

    try
    {
        await FeedClient.RunWithRefreshSlotAsync<int>(
            _ => throw new FormatException("Synthetic failure"), CancellationToken.None);
        throw new InvalidOperationException("Expected synthetic failure.");
    }
    catch (FormatException) { }
    // Saturate again: every slot must be available after cancellation and failure.
    var hold = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    int resumed = 0;
    var resumedTasks = Enumerable.Range(0, 8).Select(_ =>
        FeedClient.RunWithRefreshSlotAsync(async token =>
        {
            Interlocked.Increment(ref resumed);
            await hold.Task.WaitAsync(token);
            return true;
        }, CancellationToken.None)).ToArray();
    try
    {
        if (resumed != 8) throw new InvalidOperationException("Refresh slot leaked after failure.");
    }
    finally { hold.TrySetResult(true); }
    await Task.WhenAll(resumedTasks).WaitAsync(TimeSpan.FromSeconds(5));
}

static void VerifyOverlappingRefreshCache()
{
    var batch = DateTimeOffset.UtcNow;
    var now = batch.AddMinutes(1);
    var success = batch.AddSeconds(1);
    if (!FeedClient.CanReuseCachedEntry(success, null, null, batch, now) ||
        FeedClient.CanReuseCachedEntry(batch.AddSeconds(-1), null, null, batch, now) ||
        FeedClient.CanReuseCachedEntry(success, null, now, batch, now) ||
        !FeedClient.CanReuseCachedEntry(success, now.AddMinutes(1), now, batch, now) ||
        FeedClient.CanReuseCachedEntry(null, now, null, batch, now) ||
        FeedClient.CanReuseCachedEntry(success, now, null, batch, now))
        throw new InvalidOperationException("Overlap reuse must preserve publication deadlines and failure backoff.");
}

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
if (WebLayouts.Normalize(state.WebLayout) != WebLayouts.Comfortable ||
    WebLayouts.Normalize("unknown") != WebLayouts.Comfortable ||
    WebLayouts.Next(null) != WebLayouts.Compact ||
    WebLayouts.Next(WebLayouts.Compact) != WebLayouts.Magazine ||
    WebLayouts.Next(WebLayouts.Magazine) != WebLayouts.Comfortable)
    throw new InvalidOperationException("Web layout defaults or cycle failed.");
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
foreach (var layout in new[] { WebLayouts.Compact, WebLayouts.Comfortable, WebLayouts.Magazine })
{
    var saved = JsonSerializer.Deserialize<WidgetState>(JsonSerializer.Serialize(state with { WebLayout = layout }))!;
    using var modeSnapshot = JsonDocument.Parse(WidgetWebRenderer.Render(articles, Array.Empty<string>(), 2, saved, now));
    if (modeSnapshot.RootElement.GetProperty("layout").GetString() != layout)
        throw new InvalidOperationException("Web layout did not persist.");
}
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

var sources = Enumerable.Range(1, 654).Select(i => new FeedSource($"https://example.test/{i}", $"Feed {i}")).ToArray();
using var overview = JsonDocument.Parse(WidgetCustomizationRenderer.Render(sources, state, 0, false, false, 4, false));
var overviewBody = overview.RootElement.GetProperty("body");
if (overviewBody[0].GetProperty("actions")[0].GetProperty("type").GetString() != "Action.Execute" ||
    overviewBody[0].GetProperty("actions")[0].GetProperty("verb").GetString() != "settings" ||
    overviewBody[0].GetProperty("actions")[0].GetProperty("fallback").GetProperty("url").GetString() != "trvny-feedboard:settings" ||
    overviewBody[0].GetProperty("actions")[1].GetProperty("url").GetString() != "trvny-feedboard:settings" ||
    overviewBody[0].GetProperty("actions")[1].GetProperty("$when").GetString() != "${!$host.isUserContextAuthenticated}" ||
    overviewBody[0].GetProperty("actions")[2].GetProperty("verb").GetString() != "customize:done" ||
    overviewBody[0].GetProperty("actions")[3].GetProperty("verb").GetString() != "customize:mode" ||
    overviewBody[1].GetProperty("actions")[0].GetProperty("verb").GetString() != "customize:feeds")
    throw new InvalidOperationException("Layout controls must precede feeds.");
using var classicOverview = JsonDocument.Parse(WidgetCustomizationRenderer.Render(
    sources, state with { UseWebWidget = false }, 0, false, false, 4, false));
var classicWeb = classicOverview.RootElement.GetProperty("body")[1].GetProperty("actions")[1];
if (classicWeb.GetProperty("$when").GetString() != "${$host.isWebSupported}" ||
    overviewBody[1].GetProperty("actions")[1].TryGetProperty("$when", out _))
    throw new InvalidOperationException("Web entry must require host support; Classic escape must remain available.");

foreach (var pageSize in new[] { 1, 3, 5 })
{
    using var feedPage = JsonDocument.Parse(WidgetCustomizationRenderer.Render(sources, state, 1, false, false, pageSize, true));
    var feedBody = feedPage.RootElement.GetProperty("body");
    if (feedBody[0].GetProperty("actions")[0].GetProperty("verb").GetString() != "customize:overview" ||
        feedBody.EnumerateArray().Count(x => x.TryGetProperty("selectAction", out _)) != pageSize ||
        !feedBody.EnumerateArray().Any(x => x.TryGetProperty("text", out var text) &&
            text.GetString() == $"Feeds {pageSize + 1}-{pageSize * 2} of {sources.Length}") ||
        feedBody.EnumerateArray().First(x => x.TryGetProperty("selectAction", out _))
            .GetProperty("selectAction").GetProperty("verb").GetString() != $"customize:toggle:{sources[pageSize].StableId}")
        throw new InvalidOperationException("Feed selector paging failed.");
}

if (!WidgetHostEvents.IsCustomizationExit("""{"eventKind":"interaction","interactionKind":"exitCustomization"}""") ||
    WidgetHostEvents.IsCustomizationExit("""{"eventKind":"interaction","interactionKind":"contextMenu"}""") ||
    WidgetHostEvents.IsCustomizationExit("""{"eventKind":"visibility","interactionKind":"exitCustomization"}""") ||
    WidgetHostEvents.IsCustomizationExit("""{"interactionKind":42}""") ||
    WidgetHostEvents.IsCustomizationExit("[]") ||
    WidgetHostEvents.IsCustomizationExit("{"))
    throw new InvalidOperationException("Widget customization exit detection failed.");

if (!WidgetHostEvents.IsRenderFailure("""{"errorKind":"cardCreationFailed"}""") ||
    !WidgetHostEvents.IsRenderFailure("""{"errorKind":"cardValidation","didRenderCard":false}""") ||
    WidgetHostEvents.IsRenderFailure("""{"errorKind":"cardValidation","didRenderCard":true}""") ||
    WidgetHostEvents.IsRenderFailure("""{"errorKind":"cardValidation"}""") ||
    WidgetHostEvents.IsRenderFailure("""{"errorKind":"unknown","didRenderCard":false}""") ||
    WidgetHostEvents.IsRenderFailure("[]") ||
    WidgetHostEvents.IsRenderFailure("{"))
    throw new InvalidOperationException("Widget host render-failure detection failed.");
if (!WidgetWebRenderer.IsLocalDocument(WidgetWebRenderer.Url) ||
    !WidgetWebRenderer.IsLocalDocument("https://feedboard.invalid/widget.html") ||
    !WidgetWebRenderer.IsLocalDocument("https://feedboard.invalid/widget-v2.html?cache=1") ||
    WidgetWebRenderer.IsLocalDocument(new UriBuilder(WidgetWebRenderer.Url) { Scheme = Uri.UriSchemeHttp, Port = -1 }.Uri.AbsoluteUri) ||
    WidgetWebRenderer.IsLocalDocument("https://feedboard.invalid.evil.example/widget-v2.html") ||
    WidgetWebRenderer.IsLocalDocument("https://feedboard.invalid:444/widget-v2.html") ||
    WidgetWebRenderer.IsLocalDocument("https://feedboard.invalid/unknown") ||
    WidgetWebRenderer.IsLocalDocument("https://user@feedboard.invalid/widget-v2.html"))
    throw new InvalidOperationException("Widget document matching failed.");
if (!WidgetWebRenderer.IsLegacyTemplate("""{"metadata":{"webUrl":"https://feedboard.invalid/widget.html"}}""") ||
    WidgetWebRenderer.IsLegacyTemplate("""{"metadata":{"webUrl":"https://feedboard.invalid/widget-v2.html"}}""") ||
    WidgetWebRenderer.IsLegacyTemplate("""{"metadata":null}""") ||
    WidgetWebRenderer.IsLegacyTemplate("{"))
    throw new InvalidOperationException("Legacy widget document detection failed.");
