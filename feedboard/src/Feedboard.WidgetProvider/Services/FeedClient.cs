using Feedboard.Models;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace Feedboard.Services;

public sealed partial class FeedClient
{
    private const int MaxFeedBytes = 2 * 1024 * 1024;
    private const int MaxSiteHtmlBytes = 512 * 1024;
    private const int MaxFeedConcurrency = 8;
    private const int MaxCachedArticlesPerFeed = 24;
    private static readonly TimeSpan PublicationClockSkew = TimeSpan.FromMinutes(5);
    private const int MaxFeedsWithRichIconDiscovery = 32;
    private static readonly TimeSpan BodyTimeout = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan SiteIconCacheTtl = TimeSpan.FromHours(24);
    private static readonly TimeSpan SiteIconRetryTtl = TimeSpan.FromMinutes(5);
    private static readonly HttpClient Http = CreateHttpClient();
    private static readonly SemaphoreSlim RefreshSlots = new(MaxFeedConcurrency, MaxFeedConcurrency);
    private static readonly SemaphoreSlim IconSlots = new(2, 2);
    private static readonly ConcurrentDictionary<string, FeedCacheEntry> FeedCache = new(StringComparer.Ordinal);
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> FeedRefreshLocks = new(StringComparer.Ordinal);
    private static readonly ConcurrentDictionary<string, SiteIconCacheEntry> SiteIconCache = new(StringComparer.OrdinalIgnoreCase);

    public Task<IReadOnlyList<FeedArticle>> LoadAsync(IEnumerable<FeedSource> sources, CancellationToken cancellationToken = default) =>
        LoadAsync(sources, null, cancellationToken);

    public Task<IReadOnlyList<FeedArticle>> LoadAsync(IEnumerable<FeedSource> sources,
        Action<IReadOnlyList<FeedArticle>>? onFirstHeadlines, CancellationToken cancellationToken)
    {
        var batchStartedAt = DateTimeOffset.UtcNow;
        var enabled = sources.Where(x => x.Enabled).ToList();
        var discoverRichIcons = enabled.Count <= MaxFeedsWithRichIconDiscovery;
        return LoadEnabledAsync(enabled, (source, preview, token) => LoadSingleSafeAsync(source, batchStartedAt, discoverRichIcons, preview, token),
            onFirstHeadlines, cancellationToken);
    }

    internal static async Task<IReadOnlyList<FeedArticle>> LoadEnabledAsync(
        IReadOnlyList<FeedSource> enabled,
        Func<FeedSource, Action<IReadOnlyList<FeedArticle>>?, CancellationToken, Task<IReadOnlyList<FeedArticle>>> load,
        Action<IReadOnlyList<FeedArticle>>? onFirstHeadlines, CancellationToken cancellationToken)
    {
        var results = new IReadOnlyList<FeedArticle>[enabled.Count];
        int previewPublished = 0;
        Task? previewTask = null;
        void TryPreview(IReadOnlyList<FeedArticle> articles)
        {
            if (onFirstHeadlines is null || cancellationToken.IsCancellationRequested ||
                Volatile.Read(ref previewPublished) != 0) return;
            var preview = SelectHeadlines(articles, DateTimeOffset.UtcNow);
            if (preview.Count == 0 || Interlocked.CompareExchange(ref previewPublished, 1, 0) != 0) return;
            // Host publication must not hold the shared feed refresh lock.
            previewTask = Task.Run(() =>
            {
                if (cancellationToken.IsCancellationRequested) return;
                try { onFirstHeadlines(preview); }
                catch (Exception ex) { Trace.TraceWarning($"Feedboard preview failed: {ex}"); }
            });
        }

        Action<IReadOnlyList<FeedArticle>>? publishPreview = onFirstHeadlines is null ? null : TryPreview;
        try
        {
            await Parallel.ForEachAsync(
                Enumerable.Range(0, enabled.Count),
                new ParallelOptions { MaxDegreeOfParallelism = MaxFeedConcurrency, CancellationToken = cancellationToken },
                async (index, token) =>
                {
                    var articles = await load(enabled[index],
                        Volatile.Read(ref previewPublished) == 0 ? publishPreview : null, token);
                    results[index] = articles;
                    // Fallback when a failed feed returns cached headlines.
                    publishPreview?.Invoke(articles);
                });
        }
        finally
        {
            // Even a failed refresh must drain its preview before the caller handles failure.
            if (previewTask is not null) await previewTask;
        }
        return SelectHeadlines(results.SelectMany(x => x), DateTimeOffset.UtcNow);
    }

    internal static IReadOnlyList<FeedArticle> SelectHeadlines(IEnumerable<FeedArticle> articles, DateTimeOffset now)
    {
        // One entry per ID instead of a grouping and backing array for every headline.
        var newest = new Dictionary<string, (FeedArticle Article, int Order)>(StringComparer.Ordinal);
        foreach (var article in articles)
        {
            if (!IsPublished(article, now)) continue;
            if (!newest.TryGetValue(article.Id, out var previous))
                newest.Add(article.Id, (article, newest.Count));
            else if ((article.Published ?? DateTimeOffset.MinValue) >
                     (previous.Article.Published ?? DateTimeOffset.MinValue))
                newest[article.Id] = (article, previous.Order);
        }

        return newest.Values
            .OrderByDescending(entry => entry.Article.Published ?? DateTimeOffset.MinValue)
            .ThenBy(entry => entry.Article.FeedTitle, StringComparer.CurrentCultureIgnoreCase)
            .ThenBy(entry => entry.Order)
            .Take(50)
            .Select(entry => entry.Article)
            .ToList();
    }

    private static bool IsPublished(FeedArticle article, DateTimeOffset now) =>
        article.Published is not { } published || published <= now + PublicationClockSkew;

    public void PruneCache(IEnumerable<FeedSource> sources)
    {
        var activeUrls = sources.Where(source => source.Enabled).Select(source => source.Url).ToHashSet(StringComparer.Ordinal);
        foreach (var url in FeedCache.Keys)
        {
            if (!activeUrls.Contains(url)) FeedCache.TryRemove(url, out _);
        }

        var now = DateTimeOffset.UtcNow;
        foreach (var entry in SiteIconCache)
        {
            if (entry.Value.ExpiresAt <= now) SiteIconCache.TryRemove(entry.Key, out _);
        }

        foreach (var entry in FeedRefreshLocks)
        {
            if (!activeUrls.Contains(entry.Key) && entry.Value.CurrentCount == 1)
                FeedRefreshLocks.TryRemove(entry.Key, out _);
        }
    }

    private static async Task<IReadOnlyList<FeedArticle>> LoadSingleSafeAsync(
        FeedSource source,
        DateTimeOffset batchStartedAt,
        bool discoverRichIcon,
        Action<IReadOnlyList<FeedArticle>>? publishPreview,
        CancellationToken cancellationToken)
    {
        var refreshLock = FeedRefreshLocks.GetOrAdd(source.Url, _ => new SemaphoreSlim(1, 1));
        await refreshLock.WaitAsync(cancellationToken);
        try
        {
            FeedCache.TryGetValue(source.Url, out var cached);
            var now = DateTimeOffset.UtcNow;
            if (cached is not null && CanReuseCachedEntry(
                cached.LastSuccessAt, cached.RetryAfter, cached.NextScheduledRefreshAt, batchStartedAt, now))
                return await UseCachedArticlesAsync(source, cached, discoverRichIcon, publishPreview, cancellationToken);

            try
            {
                return await RefreshFeedAsync(source, cached, now, discoverRichIcon, publishPreview, cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or JsonException or FormatException)
            {
                Trace.TraceWarning($"Feedboard feed refresh failed for {source.Url}: {ex.Message}");
                return ApplyCustomTitle(source, RegisterFeedFailure(source.Url, now));
            }
        }
        finally
        {
            refreshLock.Release();
        }
    }

    internal static async Task<T> RunWithRefreshSlotAsync<T>(
        Func<CancellationToken, Task<T>> work, CancellationToken cancellationToken)
    {
        await RefreshSlots.WaitAsync(cancellationToken);
        try { return await work(cancellationToken); }
        finally { RefreshSlots.Release(); }
    }

    // Batch start, not worker start: reuse results from overlapping refreshes,
    // even when a feed reaches the queue long after another pin fetched it.
    internal static bool CanReuseCachedEntry(DateTimeOffset? lastSuccessAt, DateTimeOffset? retryAfter,
        DateTimeOffset? nextScheduledRefreshAt, DateTimeOffset batchStartedAt, DateTimeOffset now) =>
        retryAfter is { } retry
            ? retry > now
            : lastSuccessAt is { } success && success >= batchStartedAt &&
              (nextScheduledRefreshAt is null || nextScheduledRefreshAt > now);

    private static async Task<IReadOnlyList<FeedArticle>> UseCachedArticlesAsync(
        FeedSource source,
        FeedCacheEntry cached,
        bool discoverRichIcon,
        Action<IReadOnlyList<FeedArticle>>? publishPreview,
        CancellationToken cancellationToken)
    {
        var articles = await PublishAndEnrichAsync(source, cached.Articles, publishPreview,
            discoverRichIcon ? (items, token) => EnrichFallbackIconsAsync(cached.IconSourceUrl ?? source.Url, items, token) : null,
            cancellationToken);
        if (!ReferenceEquals(articles, cached.Articles))
            FeedCache[source.Url] = cached with { Articles = articles };
        return ApplyCustomTitle(source, articles);
    }

    private static async Task<IReadOnlyList<FeedArticle>> RefreshFeedAsync(
        FeedSource source,
        FeedCacheEntry? cached,
        DateTimeOffset requestStartedAt,
        bool discoverRichIcon,
        Action<IReadOnlyList<FeedArticle>>? publishPreview,
        CancellationToken cancellationToken)
    {
        var fetched = await RunWithRefreshSlotAsync(token =>
            FetchFeedEntryAsync(source, cached, requestStartedAt, token), cancellationToken);
        // Release the feed slot before icon enrichment; the icon task owns a separate slot.
        return await UseCachedArticlesAsync(source, fetched, discoverRichIcon, publishPreview, cancellationToken);
    }

    private static async Task<FeedCacheEntry> FetchFeedEntryAsync(
        FeedSource source, FeedCacheEntry? cached, DateTimeOffset requestStartedAt,
        CancellationToken cancellationToken)
    {
        using var response = await SendFeedRequestAsync(source, cached, cancellationToken);
        if (response.StatusCode == HttpStatusCode.NotModified && cached is not null)
        {
            return FeedCache.AddOrUpdate(
                source.Url,
                cached with { FailureCount = 0, RetryAfter = null, LastSuccessAt = DateTimeOffset.UtcNow },
                (_, current) => current with { FailureCount = 0, RetryAfter = null, LastSuccessAt = DateTimeOffset.UtcNow });
        }

        response.EnsureSuccessStatusCode();
        if (response.Content.Headers.ContentLength is > MaxFeedBytes)
            return RegisterFailedEntry(source.Url, requestStartedAt);

        using var bodyCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        bodyCts.CancelAfter(BodyTimeout);
        using var buffer = await ReadFeedBodyAsync(response, bodyCts.Token);
        if (buffer is null) return RegisterFailedEntry(source.Url, requestStartedAt);

        var finalUrl = response.RequestMessage?.RequestUri?.ToString() ?? source.Url;
        var parseSource = source with { Url = finalUrl, Title = null };
        var parsed = await ParseFeedBodyAsync(parseSource, response, buffer, bodyCts.Token);
        var now = DateTimeOffset.UtcNow;
        parsed = DeduplicateForCache(parsed, now);
        var articles = TrimCachedArticles(parsed, now);
        var nextScheduledRefreshAt = NextScheduledRefresh(parsed, articles, now);

        var entry = new FeedCacheEntry(
            articles,
            response.Headers.ETag?.ToString(),
            response.Content.Headers.LastModified,
            FailureCount: 0,
            RetryAfter: null,
            LastSuccessAt: DateTimeOffset.UtcNow,
            NextScheduledRefreshAt: nextScheduledRefreshAt,
            IconSourceUrl: finalUrl);
        FeedCache[source.Url] = entry;
        return entry;
    }

    internal static async Task<IReadOnlyList<FeedArticle>> PublishAndEnrichAsync(
        FeedSource source, IReadOnlyList<FeedArticle> articles,
        Action<IReadOnlyList<FeedArticle>>? publishPreview,
        Func<IReadOnlyList<FeedArticle>, CancellationToken, Task<IReadOnlyList<FeedArticle>>>? enrich,
        CancellationToken cancellationToken)
    {
        publishPreview?.Invoke(ApplyCustomTitle(source, articles));
        return enrich is null ? articles : await enrich(articles, cancellationToken);
    }

    private static async Task<HttpResponseMessage> SendFeedRequestAsync(
        FeedSource source, FeedCacheEntry? cached, CancellationToken cancellationToken)
    {
        using var headerCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        headerCts.CancelAfter(Http.Timeout);
        using var request = new HttpRequestMessage(HttpMethod.Get, source.Url);
        // A 304 cannot recover scheduled entries omitted by the bounded cache.
        var due = cached?.NextScheduledRefreshAt;
        if (due is null || due > DateTimeOffset.UtcNow)
        {
            if (!string.IsNullOrWhiteSpace(cached?.ETag)) request.Headers.IfNoneMatch.ParseAdd(cached.ETag);
            if (cached?.LastModified is { } lastModified) request.Headers.IfModifiedSince = lastModified;
        }

        var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, headerCts.Token);
        if (response.StatusCode != HttpStatusCode.NotModified || due is null || due > DateTimeOffset.UtcNow)
            return response;

        // Publication deadline may have passed while waiting for the lock or response.
        response.Dispose();
        using var unconditional = new HttpRequestMessage(HttpMethod.Get, source.Url);
        var fresh = await Http.SendAsync(unconditional, HttpCompletionOption.ResponseHeadersRead, headerCts.Token);
        if (fresh.StatusCode != HttpStatusCode.NotModified) return fresh;
        fresh.Dispose();
        throw new HttpRequestException("Unexpected 304 for an unconditional scheduled refresh.");
    }

    private static async Task<MemoryStream?> ReadFeedBodyAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        while (true)
        {
            var read = await stream.ReadAsync(chunk.AsMemory(0, chunk.Length), cancellationToken);
            if (read == 0) break;
            if (buffer.Length + read > MaxFeedBytes)
            {
                buffer.Dispose();
                return null;
            }
            await buffer.WriteAsync(chunk.AsMemory(0, read), cancellationToken);
        }
        buffer.Position = 0;
        return buffer;
    }

    private static async Task<IReadOnlyList<FeedArticle>> ParseFeedBodyAsync(
        FeedSource source,
        HttpResponseMessage response,
        MemoryStream buffer,
        CancellationToken cancellationToken)
    {
        var mediaType = response.Content.Headers.ContentType?.MediaType;
        if (string.Equals(mediaType, "application/feed+json", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(mediaType, "application/json", StringComparison.OrdinalIgnoreCase))
        {
            using var json = await JsonDocument.ParseAsync(buffer, cancellationToken: cancellationToken);
            return ParseJsonDocument(source, json.RootElement);
        }

        try
        {
            return ParseDocument(source, LoadFeedXml(buffer));
        }
        catch (System.Xml.XmlException)
        {
            buffer.Position = 0;
            using var json = await JsonDocument.ParseAsync(buffer, cancellationToken: cancellationToken);
            return ParseJsonDocument(source, json.RootElement);
        }
    }

    internal static XDocument LoadFeedXml(MemoryStream buffer)
    {
        try
        {
            return XDocument.Load(buffer, LoadOptions.None);
        }
        catch (XmlException)
        {
            // Recover only raw forbidden XML 1.0 C0 controls in UTF-8 feeds.
            // Never guess the encoding or disable XML validation.
            var bytes = buffer.ToArray();
            if (Array.IndexOf(bytes, (byte)0) >= 0 ||
                bytes.All(value => !IsForbiddenXmlControl(value))) throw;
            try
            {
                _ = new UTF8Encoding(false, true).GetCharCount(bytes);
            }
            catch (DecoderFallbackException ex)
            {
                throw new XmlException("Malformed feed is not valid UTF-8.", ex);
            }

            var repaired = bytes.Where(value => !IsForbiddenXmlControl(value)).ToArray();
            using var stream = new MemoryStream(repaired, writable: false);
            using var reader = XmlReader.Create(stream, new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null,
                IgnoreWhitespace = true
            });
            var document = XDocument.Load(reader, LoadOptions.None);
            if (document.Declaration?.Encoding is { } encoding &&
                !encoding.Equals("UTF-8", StringComparison.OrdinalIgnoreCase))
                throw new XmlException("Recovery requires a UTF-8 declaration.");
            return document;
        }
    }

    private static bool IsForbiddenXmlControl(byte value) =>
        value is >= 1 and <= 8 or 11 or 12 or >= 14 and <= 31;

    private static IReadOnlyList<FeedArticle> RegisterFeedFailure(string feedUrl, DateTimeOffset requestStartedAt) =>
        RegisterFailedEntry(feedUrl, requestStartedAt).Articles;

    private static FeedCacheEntry RegisterFailedEntry(string feedUrl, DateTimeOffset requestStartedAt)
    {
        return FeedCache.AddOrUpdate(
            feedUrl,
            _ => FailedEntry(Array.Empty<FeedArticle>(), 1),
            (_, current) => current.LastSuccessAt is { } success && success > requestStartedAt
                ? current
                : FailedEntry(current.Articles, Math.Min(current.FailureCount + 1, 5), current));

    }

    private static FeedCacheEntry FailedEntry(IReadOnlyList<FeedArticle> articles, int failures, FeedCacheEntry? current = null)
    {
        var delayMinutes = Math.Min(5 * (1 << (failures - 1)), 60);
        return new FeedCacheEntry(articles, current?.ETag, current?.LastModified, failures,
            DateTimeOffset.UtcNow.AddMinutes(delayMinutes), current?.LastSuccessAt, current?.NextScheduledRefreshAt, current?.IconSourceUrl);
    }

    internal static IReadOnlyList<FeedArticle> DeduplicateForCache(IEnumerable<FeedArticle> articles, DateTimeOffset now) =>
        articles.GroupBy(article => article.Id, StringComparer.Ordinal)
            .Select(group => group.Where(article => IsPublished(article, now))
                .OrderByDescending(article => article.Published)
                .FirstOrDefault() ?? group.OrderBy(article => article.Published).First())
            .ToList();

    internal static IReadOnlyList<FeedArticle> TrimCachedArticles(IReadOnlyList<FeedArticle> articles, DateTimeOffset now)
    {
        if (articles.Count <= MaxCachedArticlesPerFeed) return articles;

        const int undatedReserve = 6;
        var undated = articles.Where(article => article.Published is null).Take(MaxCachedArticlesPerFeed).ToList();
        var selectedUndated = undated.Take(undatedReserve).ToList();
        var dated = articles
            .Where(article => article.Published is not null && IsPublished(article, now))
            .OrderByDescending(article => article.Published)
            .Take(MaxCachedArticlesPerFeed - selectedUndated.Count)
            .ToList();

        var remaining = MaxCachedArticlesPerFeed - dated.Count - selectedUndated.Count;
        if (remaining > 0) selectedUndated.AddRange(undated.Skip(selectedUndated.Count).Take(remaining));
        var selected = dated.Concat(selectedUndated).ToList();
        // Keep imminent scheduled articles in spare cache slots; never evict real headlines for them.
        selected.AddRange(articles.Where(article => !IsPublished(article, now))
            .OrderBy(article => article.Published)
            .Take(MaxCachedArticlesPerFeed - selected.Count));
        return selected;
    }

    internal static DateTimeOffset? NextScheduledRefresh(
        IReadOnlyList<FeedArticle> parsed, IReadOnlyList<FeedArticle> cached, DateTimeOffset now) =>
        parsed.Except(cached)
            .Where(article => !IsPublished(article, now))
            .Select(article => article.Published - PublicationClockSkew)
            .Min();

    private static async Task<IReadOnlyList<FeedArticle>> EnrichFallbackIconsAsync(
        string feedUrl,
        IReadOnlyList<FeedArticle> articles,
        CancellationToken cancellationToken)
    {
        var fallbackIcon = FaviconFrom(feedUrl);
        if (articles.All(article => !string.Equals(article.FaviconUrl, fallbackIcon, StringComparison.OrdinalIgnoreCase)))
            return articles;

        var discoveredIcon = await GetSiteIconAsync(feedUrl, cancellationToken);
        if (string.IsNullOrWhiteSpace(discoveredIcon) || string.Equals(discoveredIcon, fallbackIcon, StringComparison.OrdinalIgnoreCase))
            return articles;

        return articles.Select(article => string.Equals(article.FaviconUrl, fallbackIcon, StringComparison.OrdinalIgnoreCase)
            ? article with { FaviconUrl = discoveredIcon }
            : article).ToList();
    }

    private static async Task<string?> GetSiteIconAsync(string feedUrl, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (!Uri.TryCreate(feedUrl, UriKind.Absolute, out var feedUri)) return null;
        var origin = feedUri.GetLeftPart(UriPartial.Authority) + "/";
        var now = DateTimeOffset.UtcNow;
        while (true)
        {
            if (SiteIconCache.TryGetValue(origin, out var cached) && cached.ExpiresAt > now)
            {
                return await cached.Value.Value.WaitAsync(cancellationToken);
            }

            var replacement = new SiteIconCacheEntry(origin, now);
            if (cached is null)
            {
                if (SiteIconCache.TryAdd(origin, replacement)) return await replacement.Value.Value.WaitAsync(cancellationToken);
            }
            else if (SiteIconCache.TryUpdate(origin, replacement, cached))
            {
                return await replacement.Value.Value.WaitAsync(cancellationToken);
            }
        }
    }

    private static async Task<string?> DiscoverSiteIconAsync(string origin)
    {
        try
        {
            // Bound queueing and HTTP work with one deadline, independent of individual waiters.
            using var timeoutCts = new CancellationTokenSource(BodyTimeout);
            // Optional discovery never queues ahead of headlines.
            if (!await IconSlots.WaitAsync(0, timeoutCts.Token)) return null;
            try
            {
                if (!await RefreshSlots.WaitAsync(0, timeoutCts.Token)) return null;
                try { return await DiscoverSiteIconCoreAsync(origin, timeoutCts.Token); }
                finally { RefreshSlots.Release(); }
            }
            finally { IconSlots.Release(); }
        }
        catch (OperationCanceledException ex)
        {
            Trace.TraceWarning($"Feedboard site icon discovery timed out for {origin}: {ex.Message}");
        }
        catch (HttpRequestException ex)
        {
            Trace.TraceWarning($"Feedboard site icon discovery failed for {origin}: {ex.Message}");
        }
        catch (IOException ex)
        {
            Trace.TraceWarning($"Feedboard site icon discovery I/O failed for {origin}: {ex.Message}");
        }
        catch (RegexMatchTimeoutException ex)
        {
            Trace.TraceWarning($"Feedboard site icon markup parsing timed out for {origin}: {ex.Message}");
        }

        return null;
    }

    private static async Task<string?> DiscoverSiteIconCoreAsync(string origin, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, origin);
        request.Headers.Accept.Clear();
        request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("text/html"));
        using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
        if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength is > MaxSiteHtmlBytes) return null;

        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var raw = new MemoryStream();
        var chunk = new byte[16 * 1024];
        while (true)
        {
            var read = await stream.ReadAsync(chunk.AsMemory(0, chunk.Length), cancellationToken);
            if (read == 0) break;
            if (raw.Length + read > MaxSiteHtmlBytes) return null;
            await raw.WriteAsync(chunk.AsMemory(0, read), cancellationToken);
        }

        raw.Position = 0;
        using var reader = new StreamReader(raw, Encoding.UTF8, detectEncodingFromByteOrderMarks: true, bufferSize: 4096, leaveOpen: false);
        var html = await reader.ReadToEndAsync(cancellationToken);

        // This deliberately uses a bounded lightweight tokenizer rather than a full HTML DOM parser.
        foreach (Match tag in LinkTagRegex().Matches(html))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var value = tag.Value;
            var rel = AttributeValue(value, "rel", cancellationToken);
            if (rel is null || !rel.Split(' ', StringSplitOptions.RemoveEmptyEntries).Any(token => token.Equals("icon", StringComparison.OrdinalIgnoreCase))) continue;
            var href = AttributeValue(value, "href", cancellationToken);
            var resolved = ResolveUrl(response.RequestMessage?.RequestUri?.ToString() ?? origin, WebUtility.HtmlDecode(href));
            if (!string.IsNullOrWhiteSpace(resolved)) return resolved;
        }
        return null;
    }

    private static string? AttributeValue(string tag, string name, CancellationToken cancellationToken)
    {
        foreach (Match match in HtmlAttributeRegex().Matches(tag))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!match.Groups[1].Value.Equals(name, StringComparison.OrdinalIgnoreCase)) continue;
            if (match.Groups[3].Success) return match.Groups[3].Value;
            if (match.Groups[4].Success) return match.Groups[4].Value;
            if (match.Groups[5].Success) return match.Groups[5].Value;
        }
        return null;
    }

    internal static IReadOnlyList<FeedArticle> ParseXml(FeedSource source, string xml) => ParseDocument(source, XDocument.Parse(xml, LoadOptions.None));
    internal static IReadOnlyList<FeedArticle> ParseJson(FeedSource source, string json) { using var document = JsonDocument.Parse(json); return ParseJsonDocument(source, document.RootElement); }

    private static IReadOnlyList<FeedArticle> ParseJsonDocument(FeedSource source, JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object) throw new FormatException("JSON Feed root must be an object.");
        var version = JsonString(root, "version");
        if (version is null || !version.StartsWith("https://jsonfeed.org/version/", StringComparison.OrdinalIgnoreCase)) throw new FormatException("Unsupported JSON Feed version.");
        var feedTitle = source.Title ?? JsonString(root, "title") ?? HostName(source.Url);
        var favicon = JsonString(root, "favicon") ?? JsonString(root, "icon") ?? FaviconFrom(source.Url);
        if (!root.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array) return Array.Empty<FeedArticle>();
        return items.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.Object).Select(item =>
        {
            var itemId = JsonString(item, "id");
            var title = JsonString(item, "title") ?? "(untitled)";
            var articleUrl = JsonString(item, "url") ?? JsonString(item, "external_url") ?? source.Url;
            var summary = JsonString(item, "summary") ?? JsonString(item, "content_text") ?? JsonString(item, "content_html");
            var published = ParseDate(JsonString(item, "date_published") ?? JsonString(item, "date_modified"));
            var thumbnail = JsonString(item, "image") ?? JsonString(item, "banner_image");
            var article = BuildArticle(source, feedTitle, title, articleUrl, summary, published, favicon, thumbnail);
            return string.IsNullOrWhiteSpace(itemId) ? article : article with { Id = StableId(source.Url, itemId) };
        }).ToList();
    }

    private static string? JsonString(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) &&
        value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static IReadOnlyList<FeedArticle> ParseDocument(FeedSource source, XDocument document)
    {
        var root = document.Root ?? throw new FormatException("Feed XML has no root element.");
        if (root.Name.LocalName.Equals("feed", StringComparison.OrdinalIgnoreCase)) return ParseAtom(source, root);
        if (root.Name.LocalName.Equals("rss", StringComparison.OrdinalIgnoreCase)) return ParseRss(source, root);
        if (root.Name.LocalName.Equals("RDF", StringComparison.OrdinalIgnoreCase)) return ParseRdf(source, root);
        throw new FormatException($"Unsupported XML feed root: {root.Name.LocalName}");
    }

    private static IReadOnlyList<FeedArticle> ParseRss(FeedSource source, XElement root)
    {
        var channel = root.Elements().FirstOrDefault(x => x.Name.LocalName == "channel") ?? root;
        var feedTitle = source.Title ?? Text(channel, "title") ?? HostName(source.Url);
        var favicon = FirstUrl(channel.Descendants().FirstOrDefault(x => x.Name.LocalName == "image"), "url") ?? FaviconFrom(source.Url);
        return channel.Elements().Where(x => x.Name.LocalName == "item").Select(item =>
        {
            var guidElement = item.Elements().FirstOrDefault(x => x.Name.LocalName.Equals("guid", StringComparison.OrdinalIgnoreCase));
            var guid = guidElement?.Value.Trim();
            var guidIsPermalink = !string.Equals((string?)guidElement?.Attribute("isPermaLink"), "false", StringComparison.OrdinalIgnoreCase);
            var guidUrl = guidIsPermalink && IsHttpUrl(guid) ? guid : null;
            var article = BuildArticle(source, feedTitle, Text(item, "title") ?? "(untitled)", FirstUrl(item, "link") ?? guidUrl ?? source.Url, Text(item, "description") ?? Text(item, "encoded"), ParseDate(Text(item, "pubDate") ?? Text(item, "date")), favicon, FindThumbnail(item, source.Url));
            return string.IsNullOrWhiteSpace(guid) ? article : article with { Id = StableId(source.Url, guid) };
        }).ToList();
    }

    private static IReadOnlyList<FeedArticle> ParseAtom(FeedSource source, XElement root)
    {
        var feedTitle = source.Title ?? Text(root, "title") ?? HostName(source.Url);
        var icon = Text(root, "icon") ?? Text(root, "logo") ?? FaviconFrom(source.Url);
        return root.Elements().Where(x => x.Name.LocalName == "entry").Select(entry =>
        {
            var entryId = Text(entry, "id")?.Trim();
            var link = entry.Elements().FirstOrDefault(x => x.Name.LocalName == "link" && ((string?)x.Attribute("rel") is null or "alternate"));
            var href = (string?)link?.Attribute("href");
            var articleUrl = string.IsNullOrWhiteSpace(href) ? source.Url : ResolveUrl(source.Url, href);
            if (string.IsNullOrWhiteSpace(articleUrl)) articleUrl = source.Url;
            var article = BuildArticle(source, feedTitle, Text(entry, "title") ?? "(untitled)", articleUrl, Text(entry, "summary") ?? Text(entry, "content"), ParseDate(Text(entry, "published") ?? Text(entry, "updated")), ResolveUrl(source.Url, icon), FindThumbnail(entry, source.Url));
            return string.IsNullOrWhiteSpace(entryId) ? article : article with { Id = StableId(source.Url, entryId) };
        }).ToList();
    }

    private static IReadOnlyList<FeedArticle> ParseRdf(FeedSource source, XElement root)
    {
        var channel = root.Elements().FirstOrDefault(x => x.Name.LocalName == "channel");
        var feedTitle = source.Title ?? Text(channel, "title") ?? HostName(source.Url);
        var favicon = FaviconFrom(source.Url);
        return root.Elements().Where(x => x.Name.LocalName == "item").Select(item => BuildArticle(source, feedTitle, Text(item, "title") ?? "(untitled)", FirstUrl(item, "link") ?? source.Url, Text(item, "description") ?? Text(item, "encoded"), ParseDate(Text(item, "date")), favicon, FindThumbnail(item, source.Url))).ToList();
    }

    private static IReadOnlyList<FeedArticle> ApplyCustomTitle(FeedSource source, IReadOnlyList<FeedArticle> articles)
    {
        if (string.IsNullOrWhiteSpace(source.Title)) return articles;
        var title = CleanText(source.Title, 120);
        if (articles.All(article => string.Equals(article.FeedTitle, title, StringComparison.Ordinal)))
            return articles;
        return articles.Select(article => string.Equals(article.FeedTitle, title, StringComparison.Ordinal)
            ? article
            : article with { FeedTitle = title }).ToList();
    }

    private static bool IsHttpUrl(string? value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);

    private static FeedArticle BuildArticle(FeedSource source, string feedTitle, string title, string url, string? summary, DateTimeOffset? published, string? favicon, string? thumbnail)
    {
        var absoluteUrl = ResolveUrl(source.Url, url);
        return new FeedArticle(StableId(absoluteUrl, title), CleanText(feedTitle, 120), CleanText(title, 240), absoluteUrl, string.IsNullOrWhiteSpace(summary) ? null : CleanText(summary, 600), published, ResolveUrl(source.Url, favicon), ResolveUrl(source.Url, thumbnail));
    }

    private static string? FindThumbnail(XElement item, string baseUrl)
    {
        var media = item.Descendants().FirstOrDefault(x => (x.Name.LocalName == "thumbnail" || x.Name.LocalName == "content") && (string?)x.Attribute("url") is not null);
        if ((string?)media?.Attribute("url") is { Length: > 0 } mediaUrl) return ResolveUrl(baseUrl, mediaUrl);
        var enclosure = item.Elements().FirstOrDefault(x => x.Name.LocalName == "enclosure" && ((string?)x.Attribute("type"))?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true);
        if ((string?)enclosure?.Attribute("url") is { Length: > 0 } enclosureUrl) return ResolveUrl(baseUrl, enclosureUrl);
        var atomImage = item.Elements().FirstOrDefault(x => x.Name.LocalName == "link" && ((string?)x.Attribute("rel")) == "enclosure" && ((string?)x.Attribute("type"))?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true);
        if ((string?)atomImage?.Attribute("href") is { Length: > 0 } atomUrl) return ResolveUrl(baseUrl, atomUrl);
        var html = Text(item, "content") ?? Text(item, "encoded") ?? Text(item, "description") ?? Text(item, "summary");
        if (!string.IsNullOrWhiteSpace(html)) { var match = ImgSrcRegex().Match(html); if (match.Success) return ResolveUrl(baseUrl, WebUtility.HtmlDecode(match.Groups[1].Value)); }
        return null;
    }

    private static string? Text(XElement? parent, string localName) => parent?.Elements().FirstOrDefault(x => x.Name.LocalName.Equals(localName, StringComparison.OrdinalIgnoreCase))?.Value;
    private static string? FirstUrl(XElement? parent, string localName) => Text(parent, localName)?.Trim();
    // RSS dates use English month/day names; Atom and JSON Feed use ISO 8601.
    private static DateTimeOffset? ParseDate(string? value) =>
        DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture,
            DateTimeStyles.AllowWhiteSpaces | DateTimeStyles.AssumeUniversal, out var date) ? date : null;
    private static string CleanText(string value, int maxLength) { var withoutTags = HtmlTagRegex().Replace(value, " "); var decoded = WebUtility.HtmlDecode(withoutTags); var collapsed = WhitespaceRegex().Replace(decoded, " ").Trim(); return collapsed.Length <= maxLength ? collapsed : collapsed[..(maxLength - 1)] + "…"; }
    private static string ResolveUrl(string baseUrl, string? candidate) { if (string.IsNullOrWhiteSpace(candidate)) return string.Empty; if (Uri.TryCreate(candidate, UriKind.Absolute, out var absolute) && (absolute.Scheme == Uri.UriSchemeHttp || absolute.Scheme == Uri.UriSchemeHttps)) return absolute.ToString(); if (Uri.TryCreate(new Uri(baseUrl), candidate, out var relative) && (relative.Scheme == Uri.UriSchemeHttp || relative.Scheme == Uri.UriSchemeHttps)) return relative.ToString(); return string.Empty; }
    private static string FaviconFrom(string url) => new Uri(new Uri(url), "/favicon.ico").ToString();
    private static string HostName(string url) => new Uri(url).Host;
    private static string StableId(string url, string title) { var hash = SHA256.HashData(Encoding.UTF8.GetBytes(url + "\n" + title)); return Convert.ToHexString(hash.AsSpan(0, 8)).ToLowerInvariant(); }

    private static HttpClient CreateHttpClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("Feedboard/0.1 (+https://github.com/travnie/twojstar)");
        client.DefaultRequestHeaders.Accept.ParseAdd("application/feed+json"); client.DefaultRequestHeaders.Accept.ParseAdd("application/json"); client.DefaultRequestHeaders.Accept.ParseAdd("application/rss+xml"); client.DefaultRequestHeaders.Accept.ParseAdd("application/atom+xml"); client.DefaultRequestHeaders.Accept.ParseAdd("application/xml"); client.DefaultRequestHeaders.Accept.ParseAdd("text/xml");
        return client;
    }

    private sealed record FeedCacheEntry(
        IReadOnlyList<FeedArticle> Articles,
        string? ETag,
        DateTimeOffset? LastModified,
        int FailureCount,
        DateTimeOffset? RetryAfter,
        DateTimeOffset? LastSuccessAt,
        DateTimeOffset? NextScheduledRefreshAt,
        string? IconSourceUrl = null);
    private sealed class SiteIconCacheEntry
    {
        private long _expiresAtTicks;
        public DateTimeOffset ExpiresAt => new(Interlocked.Read(ref _expiresAtTicks), TimeSpan.Zero);
        public Lazy<Task<string?>> Value { get; }

        public SiteIconCacheEntry(string origin, DateTimeOffset now)
        {
            _expiresAtTicks = (now + SiteIconCacheTtl).UtcTicks;
            Value = new Lazy<Task<string?>>(async () =>
            {
                var icon = await DiscoverSiteIconAsync(origin);
                var ttl = icon is null ? SiteIconRetryTtl : SiteIconCacheTtl;
                Interlocked.Exchange(ref _expiresAtTicks, (DateTimeOffset.UtcNow + ttl).UtcTicks);
                return icon;
            }, LazyThreadSafetyMode.ExecutionAndPublication);
        }
    }

    [GeneratedRegex("<link\\b[^>]*>", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 1000)] private static partial Regex LinkTagRegex();
    [GeneratedRegex("([A-Za-z_:][-A-Za-z0-9_:.]*)\\s*=\\s*(?:((?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, 1000)] private static partial Regex HtmlAttributeRegex();
    [GeneratedRegex("<img[^>]+src=[\\\"']([^\\\"']+)[\\\"']", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)] private static partial Regex ImgSrcRegex();
    [GeneratedRegex("<[^>]+>")] private static partial Regex HtmlTagRegex();
    [GeneratedRegex("\\s+")] private static partial Regex WhitespaceRegex();
}
