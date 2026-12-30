using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;

namespace Feedboard.Models;

public sealed record FeedSource(
    string Url,
    string? Title = null,
    bool Enabled = true,
    string? Id = null)
{
    [JsonIgnore]
    public string StableId => string.IsNullOrWhiteSpace(Id) ? FeedIdentity.FromUrl(Url) : Id;
}

public static class FeedUrl
{
    public static bool TryNormalize(string? url, out string normalized)
    {
        normalized = string.Empty;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)) return false;
        var builder = new UriBuilder(uri)
        {
            Scheme = uri.Scheme.ToLowerInvariant(),
            Host = uri.IdnHost.ToLowerInvariant(),
        };
        if ((builder.Scheme == Uri.UriSchemeHttp && builder.Port == 80) ||
            (builder.Scheme == Uri.UriSchemeHttps && builder.Port == 443)) builder.Port = -1;
        normalized = builder.Uri.AbsoluteUri;
        return true;
    }

    public static bool Equivalent(string? left, string? right) =>
        TryNormalize(left, out var a) && TryNormalize(right, out var b) &&
        string.Equals(a, b, StringComparison.Ordinal);
}

public static class FeedIdentity
{
    public static string FromUrl(string url)
    {
        // Stable IDs predate FeedUrl canonicalization and are persisted in widget state.
        // Keep the original identity algorithm so URL-normalization improvements never
        // silently invalidate an existing feed selection (notably for Unicode IDNs).
        var legacy = Uri.TryCreate(url, UriKind.Absolute, out var uri) ? uri.ToString() : url.Trim();
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(legacy));
        return Convert.ToHexString(hash.AsSpan(0, 16)).ToLowerInvariant();
    }
}

public sealed record FeedArticle(
    string Id,
    string FeedTitle,
    string Title,
    string Url,
    string? Summary,
    DateTimeOffset? Published,
    string? FaviconUrl,
    string? ThumbnailUrl);

public sealed record WidgetState(
    string? ExpandedArticleId = null,
    IReadOnlyList<string>? SelectedFeedUrls = null,
    IReadOnlyList<string>? ReadArticleIds = null,
    IReadOnlyList<string>? SelectedFeedIds = null,
    bool UseWebWidget = false,
    bool WebImages = false)
{
    public string? WebLayout { get; init; }
    public bool SlideshowEnabled { get; init; }
    public bool SlideshowPaused { get; init; }
    public int SlideshowSeconds { get; init; } = Slideshow.DefaultSeconds;
}

public static class WebLayouts
{
    public const string Comfortable = "comfortable";
    public const string Compact = "compact";
    public const string Magazine = "magazine";

    public static string Normalize(string? value) => value switch
    {
        Compact => Compact,
        Magazine => Magazine,
        _ => Comfortable
    };

    public static string Next(string? value) => Normalize(value) switch
    {
        Comfortable => Compact,
        Compact => Magazine,
        _ => Comfortable
    };

    public static string Label(string? value) => Normalize(value) switch
    {
        Compact => "Compact",
        Magazine => "Magazine",
        _ => "Comfortable"
    };
}
public static class Slideshow
{
    public const int DefaultSeconds = 10;
    private static readonly int[] Intervals = [5, 10, 20, 30];

    public static int NormalizeSeconds(int seconds) => Intervals.Contains(seconds) ? seconds : DefaultSeconds;

    public static int NextInterval(int seconds) =>
        Intervals[(Array.IndexOf(Intervals, NormalizeSeconds(seconds)) + 1) % Intervals.Length];

    // Stable article IDs survive refreshed/reordered snapshots. Navigating never marks an article read.
    public static IReadOnlyList<FeedArticle> Order(IReadOnlyList<FeedArticle> articles, WidgetState state)
    {
        var read = new HashSet<string>(state.ReadArticleIds ?? Array.Empty<string>(), StringComparer.Ordinal);
        return articles.OrderBy(article => read.Contains(article.Id))
            .ThenByDescending(article => article.Published ?? DateTimeOffset.MinValue).ToArray();
    }

    public static int IndexOf(IReadOnlyList<FeedArticle> articles, string? id)
    {
        for (var index = 0; index < articles.Count; index++)
            if (string.Equals(articles[index].Id, id, StringComparison.Ordinal)) return index;
        return 0;
    }

    public static string? Move(IReadOnlyList<FeedArticle> articles, string? id, int direction)
    {
        if (articles.Count == 0) return null;
        var index = IndexOf(articles, id);
        return articles[(index + direction + articles.Count) % articles.Count].Id;
    }
}
