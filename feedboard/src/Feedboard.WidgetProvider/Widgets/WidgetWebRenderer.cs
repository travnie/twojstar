using Feedboard.Models;
using System.Text.Json;

namespace Feedboard.Widgets;

public static class WidgetWebRenderer
{
    // Change the document key after the original host-loading failure; accept existing pins too.
    public const string Url = "https://feedboard.invalid/widget-v2.html";

    public static bool IsLocalDocument(string? value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        uri.Scheme == Uri.UriSchemeHttps && uri.Host == "feedboard.invalid" &&
        uri.IsDefaultPort && string.IsNullOrEmpty(uri.UserInfo) &&
        uri.AbsolutePath is "/widget.html" or "/widget-v2.html";
    public static bool IsLegacyTemplate(string? template)
    {
        if (string.IsNullOrEmpty(template)) return false;
        try
        {
            using var document = JsonDocument.Parse(template);
            var root = document.RootElement;
            return root.ValueKind == JsonValueKind.Object &&
                root.TryGetProperty("metadata", out var metadata) && metadata.ValueKind == JsonValueKind.Object &&
                metadata.TryGetProperty("webUrl", out var url) && url.ValueKind == JsonValueKind.String &&
                string.Equals(url.GetString(), "https://feedboard.invalid/widget.html", StringComparison.Ordinal);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static string Render(
        IReadOnlyList<FeedArticle> articles, IReadOnlyList<string> errors,
        int visibleFeedCount, WidgetState state, DateTimeOffset updatedAt, long revision = 0, string? slideshowArticleId = null)
    {
        var read = new HashSet<string>(state.ReadArticleIds ?? Array.Empty<string>(), StringComparer.Ordinal);
        return JsonSerializer.Serialize(new
        {
            revision,
            layout = WebLayouts.Normalize(state.WebLayout),
            slideshow = state.SlideshowEnabled,
            slideId = slideshowArticleId,
            slideshowPaused = state.SlideshowPaused,
            slideshowSeconds = Slideshow.NormalizeSeconds(state.SlideshowSeconds),
            unreadCount = articles.Count(x => !read.Contains(x.Id)),
            updated = updatedAt.LocalDateTime.ToString("HH:mm"),
            visibleFeedCount,
            errors = errors.Take(3),
            errorCount = errors.Count,
            expandedId = state.ExpandedArticleId,
            articles = articles
                .OrderBy(x => state.ExpandedArticleId == x.Id ? 0 : 1)
                .ThenBy(x => read.Contains(x.Id))
                .ThenByDescending(x => x.Published ?? DateTimeOffset.MinValue)
                .Take(60)
                .Select(x => new
                {
                    x.Id, x.Title, x.FeedTitle,
                    summary = x.Id == state.ExpandedArticleId ? x.Summary :
                        state.SlideshowEnabled ? PreviewSummary(x.Summary) : null,
                    date = x.Published?.LocalDateTime.ToString("dd MMM HH:mm"),
                    image = state.WebImages ? SafeImage(x.ThumbnailUrl) ?? SafeImage(x.FaviconUrl) : null,
                    thumbnail = state.WebImages && SafeImage(x.ThumbnailUrl) is not null,
                    read = read.Contains(x.Id)
                })
        }, JsonOptions);
    }

    private static string? PreviewSummary(string? value)
    {
        const int limit = 500;
        if (value is null || value.Length <= limit) return value;
        var length = char.IsHighSurrogate(value[limit - 1]) && char.IsLowSurrogate(value[limit])
            ? limit - 1 : limit;
        return value[..length];
    }

    private static string? SafeImage(string? value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps
            ? uri.AbsoluteUri : null;
}