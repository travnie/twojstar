using Feedboard.Models;
using System.Globalization;

namespace Feedboard.Services;

internal static class FeedDateTests
{
    internal static void Run()
    {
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
}