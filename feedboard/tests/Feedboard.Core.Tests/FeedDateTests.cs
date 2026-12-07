using Feedboard.Models;
using System.Globalization;

namespace Feedboard.Services;

internal static class FeedDateTests
{
    internal static void Run()
    {
        FutureHeadlines();
        var original = CultureInfo.CurrentCulture;
        try
        {
            foreach (var culture in new[] { "pl-PL", "en-US", "de-DE" })
            {
                CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo(culture);
                var source = new FeedSource("https://example.test/rss");
                var items = FeedClient.ParseXml(source, """
                    <rss version="2.0"><channel><title>Example</title>
                      <item><title>Newest</title><link>https://example.test/1</link><pubDate>Thu, 03 Dec 26 20:27:47 +0000</pubDate></item>
                      <item><title>Older</title><link>https://example.test/2</link><pubDate>Fri, 27 Nov 26 00:24:43 +0000</pubDate></item>
                      <item><title>Invalid</title><link>https://example.test/3</link><pubDate>not a date</pubDate></item>
                      <item><title>No offset</title><link>https://example.test/4</link><pubDate>2026-12-06T15:00:00</pubDate></item>
                    </channel></rss>
                    """);
                if (items[0].Published != new DateTimeOffset(2026, 12, 3, 20, 27, 47, TimeSpan.Zero) ||
                    items[1].Published != new DateTimeOffset(2026, 11, 27, 0, 24, 43, TimeSpan.Zero) ||
                    items[2].Published is not null ||
                    items[3].Published != new DateTimeOffset(2026, 12, 6, 15, 0, 0, TimeSpan.Zero))
                    throw new InvalidOperationException($"Culture-sensitive RSS dates: {culture}");

                var atom = FeedClient.ParseXml(source, """
                    <feed xmlns="http://www.w3.org/2005/Atom"><title>Atom</title>
                      <entry><title>Article</title><id>one</id><updated>2026-12-06T15:00:00+02:00</updated></entry>
                    </feed>
                    """);
                var json = FeedClient.ParseJson(source, """
                    {"version":"https://jsonfeed.org/version/1.1","title":"JSON","items":[{"id":"one","title":"Article","date_published":"2026-12-06T13:00:00Z"}]}
                    """);
                var expected = new DateTimeOffset(2026, 12, 6, 13, 0, 0, TimeSpan.Zero);
                if (atom.Single().Published != expected || json.Single().Published != expected)
                    throw new InvalidOperationException($"ISO date regression: {culture}");
            }
        }
        finally
        {
            CultureInfo.CurrentCulture = original;
        }
    }

    private static void FutureHeadlines()
    {
        var now = new DateTimeOffset(2026, 12, 7, 12, 0, 0, TimeSpan.Zero);
        FeedArticle Article(string id, DateTimeOffset? date) =>
            new(id, "Feed", id, "https://example.test/" + id, null, date, null, null);
        var future = Enumerable.Range(1, 60).Select(i => Article("future-" + i, now.AddDays(i))).ToArray();
        var recent = Article("recent", now.AddMinutes(-1));
        var undated = Article("undated", null);
        var skew = Article("skew", now.AddMinutes(5));
        var input = future.Concat(new[] { recent, undated, skew }).ToArray();
        var cache = FeedClient.TrimCachedArticles(input, now);
        var visible = FeedClient.SelectHeadlines(cache, now);
        if (cache.Count != 24 || !visible.Select(x => x.Id).SequenceEqual(new[] { "skew", "recent", "undated" }))
            throw new InvalidOperationException("Future articles displaced valid headlines.");
        if (FeedClient.SelectHeadlines(cache, now.AddDays(1)).All(x => x.Id != "future-1"))
            throw new InvalidOperationException("A retained scheduled article must become visible when due.");
        if (FeedClient.SelectHeadlines(future, now).Count != 0)
            throw new InvalidOperationException("Future-only feed must not dominate the list.");
        var full = Enumerable.Range(1, 24).Select(i => Article("past-" + i, now.AddMinutes(-i)))
            .Append(future[0]).ToArray();
        var fullCache = FeedClient.TrimCachedArticles(full, now);
        if (FeedClient.NextScheduledRefresh(full, fullCache, now) != now.AddDays(1).AddMinutes(-5))
            throw new InvalidOperationException("Evicted scheduled entries need unconditional refresh when due.");
        if (FeedClient.NextScheduledRefresh(input, input, now) is not null)
            throw new InvalidOperationException("Retained scheduled entries do not require a forced fetch.");
        var repeated = Enumerable.Repeat(future[0], 24).Append(future[1]).Append(recent);
        var distinct = FeedClient.DeduplicateForCache(repeated, now);
        if (distinct.Count != 3 || FeedClient.TrimCachedArticles(distinct, now).Count != 3)
            throw new InvalidOperationException("Duplicate scheduled articles must not consume cache slots.");
        var sameId = recent with { Published = now.AddMonths(3) };
        if (FeedClient.DeduplicateForCache(new[] { sameId, recent }, now).Single() != recent)
            throw new InvalidOperationException("Cache must prefer eligible articles for duplicate IDs.");
        if (FeedClient.SelectHeadlines(new[] { sameId, recent }, now).Single() != recent)
            throw new InvalidOperationException("Future duplicate must not hide a valid article.");
    }
}
