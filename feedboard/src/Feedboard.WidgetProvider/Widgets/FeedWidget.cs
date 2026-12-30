using Feedboard.Models;
using Feedboard.Services;
using Microsoft.Windows.Widgets;
using Microsoft.Windows.Widgets.Providers;
using System.Diagnostics;
using System.Text.Json;

namespace Feedboard.Widgets;

public sealed class FeedWidget : IDisposable
{
    public const string DefinitionId = "Feedboard_Headlines";
    private const int MaxRememberedReadArticles = 200;
    private static readonly TimeSpan SettingsCatchUpDelay = TimeSpan.FromMinutes(2);

    private readonly string _id;
    private readonly FeedStore _store = new();
    private readonly AppSettingsStore _settingsStore = new();
    private readonly FeedClient _client = new();
    private readonly SemaphoreSlim _refreshGate = new(1, 1);
    private readonly CancellationTokenSource _disposeCts = new();
    private readonly object _lifecycleGate = new();
    private readonly object _stateGate = new();
    private readonly object _publishGate = new();

    private IReadOnlyList<FeedArticle> _articles = Array.Empty<FeedArticle>();
    private bool _hasPartialHeadlines;
    private IReadOnlyList<FeedSource> _customizationSources = Array.Empty<FeedSource>();
    private IReadOnlyList<string> _feedErrorLabels = Array.Empty<string>();
    private int _visibleFeedCount = -1;
    private WidgetState _state;
    private WidgetSize _size;
    private Timer? _timer;
    private TimeSpan _refreshInterval = TimeSpan.FromMinutes(AppSettingsStore.DefaultRefreshIntervalMinutes);
    private DateTimeOffset _updatedAt = DateTimeOffset.Now;
    private DateTimeOffset _lastRefreshCompletedAt = DateTimeOffset.MinValue;
    // Access under _lifecycleGate. Stale when the feed list may have changed since the last refresh started.
    private long _staleVersion;
    private long _syncedVersion;
    // Set when Settings launches; the next activation refreshes regardless of the normal interval.
    private bool _refreshAfterSettings;
    private bool _refreshOnActivate;
    private int _customizationPage;
    private bool _customizationSourcesLoaded;
    private bool _customizationLoadFailed;
    private bool _isCustomizing;
    private readonly CustomizationHandoff _customizationHandoff = new();
    // Slideshow cursor and one-shot timer are transient; preferences are in WidgetState.
    // Access under _publishGate, cursor also under _stateGate.
    private Timer? _slideshowTimer;
    private long _slideshowGeneration;
    private string? _slideshowArticleId;
    private bool _selectionEditedDuringCustomization;
    private bool _choosingFeeds;
    private long _webRevision;
    private long _lastWebAckAt;
    private long _lastWebChoiceAt;
    private long _lastDeactivatedAt;
    // Access under _publishGate.
    private bool _active;
    private CancellationTokenSource? _webHandshake;
    private volatile bool _disposed;

    public FeedWidget(string id, string customState, WidgetSize size)
    {
        _id = id;
        _state = ParseState(customState);
        _size = size;
    }

    public void Activate()
    {
        // Lock order is always _publishGate -> _lifecycleGate so _active and _timer move together.
        lock (_publishGate)
        {
            if (_disposed) return;
            _active = true;
            if (_customizationHandoff.ExpiredOnActivate(Stopwatch.GetTimestamp()) &&
                ResetCustomization(out var selectionChanged) && selectionChanged)
            {
                lock (_lifecycleGate) { _staleVersion++; }
            }
            PushCurrentCard();
            lock (_lifecycleGate)
            {
                if (_disposed) return;
                // Settings edits since last activation: force a refresh now. Timer callback consumes _refreshAfterSettings
                // so the forced refresh queues behind a running one; the catch-up tick never consumes _refreshOnActivate.
                var forceNow = _refreshOnActivate || _refreshAfterSettings; // flag survives a tick that never ran
                _refreshOnActivate = false;
                if (forceNow) _refreshAfterSettings = true;
                var dueTime = forceNow ? TimeSpan.Zero : NextRefreshDelayLocked(DateTimeOffset.UtcNow);
                if (_timer is null) _timer = new Timer(_ => RefreshTimerCallback(), null, dueTime, _refreshInterval);
                else if (forceNow) _timer.Change(dueTime, _refreshInterval);
            }
        }
    }

    public void Deactivate()
    {
        Timer? timer;
        lock (_publishGate)
        {
            _active = false;
            _lastDeactivatedAt = Stopwatch.GetTimestamp();
            CancelWebHandshake();
            CancelSlideshow();
            var wasCustomizing = !_customizationHandoff.PreserveOnDeactivate(_lastDeactivatedAt) &&
                ResetCustomization(out _);
            // Replace a stale customization template with the regular view.
            if (wasCustomizing) PushCurrentCard();
            lock (_lifecycleGate)
            {
                timer = _timer;
                _timer = null;
                // Selection may have changed mid-refresh; force a refresh on next activation.
                if (wasCustomizing) _staleVersion++;
            }
        }

        timer?.Dispose();
    }

    public Task RefreshAsync(CancellationToken cancellationToken = default) =>
        RefreshAsync(waitForTurn: false, cancellationToken);

    private async Task RefreshAsync(bool waitForTurn, CancellationToken cancellationToken)
    {
        if (_disposed) return;

        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _disposeCts.Token);
        var refreshToken = linkedCts.Token;
        bool entered;
        try
        {
            entered = waitForTurn
                ? await WaitForRefreshTurnAsync(refreshToken)
                : await _refreshGate.WaitAsync(0, refreshToken);
        }
        catch (OperationCanceledException) when (refreshToken.IsCancellationRequested)
        {
            return;
        }
        if (!entered) return;

        var refreshSucceeded = false;
        IReadOnlyList<string>? selectedFeedIds = null;
        var selectionCaptured = false;
        long versionAtStart;
        lock (_lifecycleGate) { versionAtStart = _staleVersion; }
        try
        {
            await UpdateRefreshIntervalAsync(refreshToken);
            var allSources = await _store.LoadAsync(refreshToken);
            _client.PruneCache(allSources);
            lock (_stateGate)
            {
                _customizationSources = allSources.Where(source => source.Enabled).ToList();
                _customizationSourcesLoaded = true;
                _customizationLoadFailed = false;
                ClampCustomizationPageLocked();
            }
            var sources = allSources;
            MigrateLegacyFeedSelection();
            lock (_stateGate)
            {
                selectedFeedIds = _state.SelectedFeedIds?.ToList();
                selectionCaptured = true;
            }
            if (selectedFeedIds is not null)
            {
                var selected = new HashSet<string>(selectedFeedIds, StringComparer.Ordinal);
                sources = sources.Where(source => selected.Contains(source.StableId)).ToList();
            }

            var visibleFeedCount = sources.Count(source => source.Enabled);
            var articles = await _client.LoadAsync(sources, preview =>
            {
                lock (_lifecycleGate)
                lock (_stateGate)
                {
                    if (_disposed || refreshToken.IsCancellationRequested || _articles.Count != 0 || _staleVersion != versionAtStart) return;
                    if (!SelectionMatchesLocked(selectedFeedIds)) return;
                    _visibleFeedCount = visibleFeedCount;
                    _articles = preview;
                    _feedErrorLabels = Array.Empty<string>();
                    _hasPartialHeadlines = true;
                    _updatedAt = DateTimeOffset.Now;
                }
                PushCurrentCard();
            }, refreshToken);
            var errors = _client.GetErrorStatuses(sources)
                .Select(status => status.FeedUrl)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);
            var feedErrorLabels = sources
                .Where(source => errors.Contains(source.Url))
                .Select(source => source.Title ?? source.Url)
                .ToList();

            lock (_lifecycleGate)
            lock (_stateGate)
            {
                if (_staleVersion != versionAtStart || !SelectionMatchesLocked(selectedFeedIds)) return;
                _visibleFeedCount = visibleFeedCount;
                _articles = articles;
                _hasPartialHeadlines = false;
                _feedErrorLabels = feedErrorLabels;
                _updatedAt = DateTimeOffset.Now;
                if (_state.ExpandedArticleId is not null && _articles.All(x => x.Id != _state.ExpandedArticleId))
                {
                    _state = _state with { ExpandedArticleId = null };
                }
            }

            refreshSucceeded = true;
            PushCurrentCard();
        }
        catch (OperationCanceledException) when (refreshToken.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            Trace.TraceError($"Feedboard refresh failed: {ex}");
            var showInitialFailure = false;
            lock (_lifecycleGate)
            lock (_stateGate)
            {
                if (_disposed || _staleVersion != versionAtStart ||
                    (selectionCaptured && !SelectionMatchesLocked(selectedFeedIds))) return;
                if (_visibleFeedCount < 0 || _hasPartialHeadlines)
                {
                    _visibleFeedCount = Math.Max(1, _visibleFeedCount);
                    _feedErrorLabels = new[] { "Feed refresh" };
                    _updatedAt = DateTimeOffset.Now;
                    showInitialFailure = true;
                }
            }
            if (showInitialFailure) PushCurrentCard();
        }
        finally
        {
            lock (_lifecycleGate)
            {
                if (!_disposed && refreshSucceeded)
                {
                    _lastRefreshCompletedAt = DateTimeOffset.UtcNow;
                    _syncedVersion = versionAtStart;
                }
            }
            _refreshGate.Release();
        }
    }

    private async Task<bool> WaitForRefreshTurnAsync(CancellationToken cancellationToken)
    {
        await _refreshGate.WaitAsync(cancellationToken);
        if (_disposed)
        {
            _refreshGate.Release();
            return false;
        }

        return true;
    }

    public void BeginCustomization(bool preserveHandoff = true)
    {
        lock (_publishGate)
        {
            if (_disposed) return;
            if (preserveHandoff) _customizationHandoff.Begin(Stopwatch.GetTimestamp());
            else _customizationHandoff.Clear();
            BeginCustomizationLocked();
        }
    }

    private void BeginCustomizationLocked()
    {
        lock (_stateGate)
        {
            if (_disposed) return;
            MigrateLegacyFeedSelectionLocked();
            _customizationPage = 0;
            _choosingFeeds = false;
            _customizationLoadFailed = false;
            if (_customizationSources.Count == 0) _customizationSourcesLoaded = false;
            if (!_isCustomizing) _selectionEditedDuringCustomization = false;
            _isCustomizing = true;
        }

        // The host expects the customization template during this callback. Publish
        // cached content (or a tiny loading card) immediately, then refresh the list.
        PushCustomizationCard();
        _ = ReloadCustomizationSourcesSafelyAsync();
    }

    public void EndCustomization() => EndCustomization(refresh: true);

    private void EndCustomization(bool refresh)
    {
        lock (_publishGate)
        {
            if (!ResetCustomization(out var selectionChanged)) return;
            PushCurrentCard();
            if (refresh || selectionChanged) _ = RefreshAsync(waitForTurn: true, CancellationToken.None);
        }
    }

    // Feed edits happen in the Settings app after launch; refresh on next activation, not at launch.
    private void MarkRefreshStale()
    {
        lock (_lifecycleGate)
        {
            _refreshAfterSettings = true;
            _refreshOnActivate = true;
            // Widget may stay active while Settings is open: catch up once shortly after, and again on next activation.
            _timer?.Change(SettingsCatchUpDelay, _refreshInterval);
        }
    }

    public void OnStoreChanged()
    {
        lock (_lifecycleGate)
        {
            if (_disposed) return;
            _staleVersion++;
            _refreshAfterSettings = true;
            _refreshOnActivate = true;
            // Atomic file replacement can generate multiple events. Coalesce before refreshing.
            _timer?.Change(TimeSpan.FromSeconds(2), _refreshInterval);
        }
    }

    private bool ResetCustomization(out bool selectionChanged)
    {
        lock (_stateGate)
        {
            selectionChanged = false;
            if (_disposed || !_isCustomizing) return false;
            // An intermediate selection may already have published or invalidated a refresh.
            selectionChanged = _selectionEditedDuringCustomization;
            _selectionEditedDuringCustomization = false;
            _isCustomizing = false;
            _customizationHandoff.Clear();
            _choosingFeeds = false;
            return true;
        }
    }

    private async Task ReloadCustomizationSourcesSafelyAsync()
    {
        try
        {
            var sources = (await _store.LoadAsync(_disposeCts.Token))
                .Where(source => source.Enabled)
                .ToList();
            var publish = false;
            lock (_stateGate)
            {
                _customizationSources = sources;
                _customizationSourcesLoaded = true;
                _customizationLoadFailed = false;
                ClampCustomizationPageLocked();
                publish = _isCustomizing;
            }
            if (publish) PushCustomizationCard();
        }
        catch (OperationCanceledException) when (_disposeCts.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            Trace.TraceError($"Feedboard customization failed: {ex}");
            var publish = false;
            lock (_stateGate)
            {
                _customizationSourcesLoaded = true;
                _customizationLoadFailed = _customizationSources.Count == 0;
                publish = _isCustomizing;
            }
            if (publish) PushCustomizationCard();
        }
    }

    public void UpdateContext(WidgetSize size)
    {
        lock (_stateGate)
        {
            var previousSize = _size;
            _size = size;
            ClampCustomizationPageLocked();
            if ((int)size < (int)previousSize && _state.ExpandedArticleId is not null)
            {
                _state = _state with { ExpandedArticleId = null };
            }
        }
        PushCurrentCard();
    }

    public void OnActionInvoked(WidgetActionInvokedArgs args)
    {
        lock (_publishGate) HandleAction(args.Verb);
    }

    public void OnWebMessage(string message)
    {
        lock (_publishGate) HandleWebMessage(message);
    }

    private void HandleWebMessage(string message)
    {
        lock (_stateGate)
        {
            if (_disposed || _isCustomizing || !_state.UseWebWidget) return;
        }

        if (message == "ready")
        {
            EnsureWebHandshake(hostRequested: true);
            SendWebSnapshot();
            return;
        }
        if (message.StartsWith("web:ack:", StringComparison.Ordinal))
        {
            if (long.TryParse(message.AsSpan("web:ack:".Length), out var revision) && revision == _webRevision)
            {
                _lastWebAckAt = Stopwatch.GetTimestamp();
                CancelWebHandshake();
            }
            return;
        }
        const string cursorPrefix = "slide:cursor:";
        if (message.Length <= 512 && message.StartsWith(cursorPrefix, StringComparison.Ordinal))
        {
            var id = message[cursorPrefix.Length..];
            lock (_stateGate)
            {
                if (_state.SlideshowEnabled && _articles.Any(article => article.Id == id))
                    _slideshowArticleId = id;
            }
            return;
        }
        if (message == "classic")
        {
            RecordWebChoice();
            lock (_stateGate) { _state = _state with { UseWebWidget = false }; }
            PushCurrentCard();
            return;
        }
        if (message == "mode")
        {
            CycleWebLayout();
            PushCurrentCard();
            return;
        }
        if (message is "refresh" or "settings" or "collapse" or "customize:open" or "slide:pause" ||
            (message.Length <= 512 && (message.StartsWith("open:", StringComparison.Ordinal) ||
                                      message.StartsWith("expand:", StringComparison.Ordinal))))
            HandleAction(message);
    }

    private void CycleWebLayout()
    {
        lock (_stateGate)
        {
            if (_state.UseWebWidget)
                _state = _state with { WebLayout = WebLayouts.Next(_state.WebLayout) };
        }
    }

    private void HandleAction(string verb)
    {
        const string expandPrefix = "expand:";
        const string openPrefix = "open:";
        const string customizeTogglePrefix = "customize:toggle:";
        bool customizing;
        lock (_stateGate) { customizing = _isCustomizing; }

        if (verb == "customize:open")
        {
            // Classic inline settings do not switch host surfaces; Web -> card does.
            bool web;
            lock (_stateGate) { web = _state.UseWebWidget; }
            if (!customizing) BeginCustomization(preserveHandoff: web);
            return;
        }
        if (!customizing && verb is ("slide:prev" or "slide:next" or "slide:pause"))
        {
            lock (_stateGate)
            {
                if (!_state.SlideshowEnabled || _state.ExpandedArticleId is not null) return;
                if (verb == "slide:pause")
                    _state = _state with { SlideshowPaused = !_state.SlideshowPaused };
                else MoveSlideLocked(verb == "slide:next" ? 1 : -1);
            }
            PushCurrentCard();
            return;
        }

        if (verb == "settings")
        {
            HostDiagnostics.Write("settings.request", _id);
            _ = Task.Run(OpenSettingsAsync);
            if (customizing) EndCustomization(refresh: false);
            MarkRefreshStale();
            return;
        }

        if (!customizing && verb == "layout")
        {
            RecordWebChoice();
            lock (_stateGate) { _state = _state with { UseWebWidget = !_state.UseWebWidget }; }
            PushCurrentCard();
            return;
        }

        if (!customizing && verb == "collapse")
        {
            lock (_stateGate) { _state = _state with { ExpandedArticleId = null }; }
            PushCurrentCard();
            return;
        }

        if (!customizing && verb == "refresh")
        {
            _ = RefreshAsync();
            return;
        }

        if (customizing)
        {
            if (verb is "customize:feeds" or "customize:overview")
            {
                lock (_stateGate) { _choosingFeeds = verb == "customize:feeds"; }
                PushCustomizationCard();
                return;
            }
            if (verb == "customize:web")
            {
                lock (_stateGate)
                {
                    if (!_isCustomizing) return;
                    RecordWebChoice();
                    _state = _state with { UseWebWidget = !_state.UseWebWidget };
                }
                PushCustomizationCard();
                return;
            }
            if (verb is "customize:slideshow" or "customize:slide-interval")
            {
                lock (_stateGate)
                {
                    if (verb == "customize:slideshow")
                    {
                        _state = _state with
                        {
                            SlideshowEnabled = !_state.SlideshowEnabled,
                            SlideshowPaused = false,
                            ExpandedArticleId = null
                        };
                        _slideshowArticleId = null;
                    }
                    else _state = _state with { SlideshowSeconds = Slideshow.NextInterval(_state.SlideshowSeconds) };
                }
                PushCustomizationCard();
                return;
            }
            if (verb == "customize:mode")
            {
                CycleWebLayout();
                PushCustomizationCard();
                return;
            }
            if (verb == "customize:web-images")
            {
                lock (_stateGate) { _state = _state with { WebImages = !_state.WebImages }; }
                PushCustomizationCard();
                return;
            }
            if (verb == "customize:done")
            {
                EndCustomization(refresh: false);
                return;
            }
            if (verb == "customize:all")
            {
                lock (_stateGate)
                {
                    if (_state.SelectedFeedIds is not null)
                    {
                        _selectionEditedDuringCustomization = true;
                        InvalidatePartialHeadlinesLocked();
                    }
                    _state = _state with { SelectedFeedUrls = null, SelectedFeedIds = null };
                }
                PushCustomizationCard();
                return;
            }
            if (verb == "customize:page:prev" || verb == "customize:page:next")
            {
                lock (_stateGate)
                {
                    _customizationPage += verb.EndsWith("next", StringComparison.Ordinal) ? 1 : -1;
                    ClampCustomizationPageLocked();
                }
                PushCustomizationCard();
                return;
            }
            if (verb.StartsWith(customizeTogglePrefix, StringComparison.Ordinal))
            {
                var feedId = verb[customizeTogglePrefix.Length..];
                var changed = false;
                lock (_stateGate)
                {
                    if (_customizationSources.Any(source => string.Equals(source.StableId, feedId, StringComparison.Ordinal)))
                    {
                        ToggleCustomizationSourceLocked(feedId);
                        changed = true;
                    }
                }
                if (changed) PushCustomizationCard();
            }
            return;
        }

        if (verb.StartsWith(expandPrefix, StringComparison.Ordinal))
        {
            var articleId = verb[expandPrefix.Length..];
            var changed = false;
            lock (_stateGate)
            {
                if (_articles.Any(x => x.Id == articleId))
                {
                    MarkArticleReadLocked(articleId);
                    _state = _state with { ExpandedArticleId = articleId };
                    changed = true;
                }
            }
            if (changed) PushCurrentCard();
            return;
        }

        if (verb.StartsWith(openPrefix, StringComparison.Ordinal))
        {
            var articleId = verb[openPrefix.Length..];
            FeedArticle? article;
            lock (_stateGate) { article = _articles.FirstOrDefault(x => x.Id == articleId); }
            if (article is not null && Uri.TryCreate(article.Url, UriKind.Absolute, out var uri) &&
                (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
            {
                try
                {
                    Process.Start(new ProcessStartInfo(uri.ToString()) { UseShellExecute = true });
                    lock (_stateGate)
                    {
                        MarkArticleReadLocked(articleId);
                        if (_state.ExpandedArticleId == articleId)
                            _state = _state with { ExpandedArticleId = null };
                    }
                    PushCurrentCard();
                }
                catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception or PlatformNotSupportedException)
                {
                    Trace.TraceError($"Feedboard failed to open article: {ex}");
                }
            }
        }
    }

    private static async Task OpenSettingsAsync()
    {
        // Shell activation of the registered URI works even when the widget host blocks it.
        try
        {
            Process.Start(new ProcessStartInfo(WidgetSettingsAction.Protocol)
            {
                UseShellExecute = true
            })?.Dispose();
            HostDiagnostics.Write("settings.protocol.requested");
            return;
        }
        catch (System.ComponentModel.Win32Exception ex)
        {
            HostDiagnostics.Write("settings.protocol.failure", detail: HostDiagnostics.Error(ex));
        }
        catch (InvalidOperationException ex)
        {
            HostDiagnostics.Write("settings.protocol.failure", detail: HostDiagnostics.Error(ex));
        }

        string appId;
        try
        {
            var package = Windows.ApplicationModel.Package.Current;
            appId = $"{package.Id.FamilyName}!Settings";
            try
            {
                var entries = await package.GetAppListEntriesAsync();
                var entry = entries.FirstOrDefault(x => string.Equals(x.AppUserModelId, appId, StringComparison.Ordinal));
                if (entry is not null && await entry.LaunchAsync())
                {
                    HostDiagnostics.Write("settings.app-list.accepted");
                    return;
                }
                HostDiagnostics.Write(entry is null ? "settings.app-list.missing" : "settings.app-list.rejected");
                Trace.TraceWarning("Feedboard Settings activation was not accepted; trying shell.");
            }
            catch (Exception ex)
            {
                HostDiagnostics.Write("settings.app-list.failure", detail: HostDiagnostics.Error(ex));
                Trace.TraceWarning($"Feedboard Settings app-list activation failed: {ex.Message}");
            }

            Process.Start(new ProcessStartInfo("explorer.exe", $"shell:AppsFolder\\{appId}")
            {
                UseShellExecute = true
            })?.Dispose();
            HostDiagnostics.Write("settings.shell.requested");
        }
        catch (Exception ex)
        {
            HostDiagnostics.Write("settings.failure", detail: HostDiagnostics.Error(ex));
            Trace.TraceError($"Feedboard failed to open settings: {ex}");
        }
    }

    public void PushCurrentCard()
    {
        lock (_publishGate)
        {
            IReadOnlyList<FeedArticle> articles;
            IReadOnlyList<string> errors;
            IReadOnlyList<FeedSource> customizationSources;
            int visibleFeedCount;
            int customizationPage;
            WidgetState state;
            WidgetState renderState;
            string? slideId;
            DateTimeOffset updatedAt;
            WidgetSize size;
            bool customizing;
            bool customizationLoading;
            bool customizationLoadFailed;
            bool choosingFeeds;
            lock (_stateGate)
            {
                if (_disposed) return;
                customizing = _isCustomizing;
                articles = _articles;
                errors = _feedErrorLabels;
                customizationSources = _customizationSources;
                visibleFeedCount = _visibleFeedCount;
                customizationPage = _customizationPage;
                state = _state;
                renderState = RenderStateLocked();
                if (state.SlideshowEnabled && articles.Count > 0)
                {
                    var slides = Slideshow.Order(articles, state);
                    _slideshowArticleId = slides[Slideshow.IndexOf(slides, _slideshowArticleId)].Id;
                }
                slideId = _slideshowArticleId;
                updatedAt = _updatedAt;
                size = _size;
                customizationLoading = !_customizationSourcesLoaded;
                customizationLoadFailed = _customizationLoadFailed;
                choosingFeeds = _choosingFeeds;
            }

            var template = customizing
                ? WidgetCustomizationRenderer.Render(
                    customizationSources, state, customizationPage, customizationLoading, customizationLoadFailed, CustomizationPageSize(size), choosingFeeds)
                : WidgetCardRenderer.Render(articles, errors, visibleFeedCount, renderState, updatedAt, slideId);
            if (customizing || !state.UseWebWidget) CancelWebHandshake();
            else EnsureWebHandshake();

            HostDiagnostics.Write("publish", _id, $"size={size} web={state.UseWebWidget} customize={customizing} articles={articles.Count} errors={errors.Count}");
            UpdateWidget(template, state);
            if (!customizing && state.UseWebWidget) SendWebSnapshot();
            ScheduleSlideshow();
        }
    }

    private void MoveSlideLocked(int direction) =>
        _slideshowArticleId = Slideshow.Move(Slideshow.Order(_articles, _state), _slideshowArticleId, direction);

    private bool CanRotateLocked() => !_disposed && _active && !_isCustomizing &&
        !_state.UseWebWidget && _state.SlideshowEnabled && !_state.SlideshowPaused &&
        _state.ExpandedArticleId is null && _articles.Count > 1;

    private void ScheduleSlideshow()
    {
        CancelSlideshow();
        lock (_stateGate)
        {
            if (!CanRotateLocked()) return;
            var generation = _slideshowGeneration;
            _slideshowTimer = new Timer(_ => RotateSlideshow(generation), null,
                TimeSpan.FromSeconds(Slideshow.NormalizeSeconds(_state.SlideshowSeconds)), Timeout.InfiniteTimeSpan);
        }
    }

    private void CancelSlideshow()
    {
        _slideshowGeneration++;
        _slideshowTimer?.Dispose();
        _slideshowTimer = null;
    }

    private void RotateSlideshow(long generation)
    {
        lock (_publishGate)
        {
            try
            {
                lock (_stateGate)
                {
                    if (generation != _slideshowGeneration || !CanRotateLocked()) return;
                    MoveSlideLocked(1);
                }
                PushCurrentCard();
            }
            catch (Exception ex)
            {
                Trace.TraceWarning($"Feedboard slideshow update failed: {ex.Message}");
                ScheduleSlideshow();
            }
        }
    }

    // Call under _publishGate, before changing the layout.
    private void RecordWebChoice()
    {
        _lastWebChoiceAt = Stopwatch.GetTimestamp();
        CancelWebHandshake();
    }

    public void RecoverFromRenderFailure(long failedAt)
    {
        lock (_publishGate)
        {
            // No host render ID is exposed. Discard delayed work superseded locally.
            if (failedAt <= _lastDeactivatedAt || failedAt <= _lastWebAckAt || failedAt <= _lastWebChoiceAt) return;
            RestoreClassic("host render failure");
        }
    }

    public void RecoverLegacyWebPin(long recoveredAt)
    {
        lock (_publishGate)
        {
            // Host may never activate a broken stored navigation. Repair once on upgrade.
            // If the new document already acknowledged, leave that working view alone.
            if (_lastWebAckAt != 0 || _lastWebChoiceAt >= recoveredAt) return;
            RestoreClassic("legacy web document");
        }
    }

    // Caller holds _publishGate. Preserve selection, history and presentation preferences.
    private void RestoreClassic(string reason)
    {
        lock (_stateGate)
        {
            if (_disposed || _isCustomizing || !_state.UseWebWidget) return;
            _state = _state with { UseWebWidget = false };
        }
        try
        {
            HostDiagnostics.Write("recover.classic", _id, reason);
            Trace.TraceWarning($"Feedboard {reason}; restoring classic layout.");
            PushCurrentCard();
        }
        catch (Exception ex)
        {
            // A rejected update did not persist Classic; leave Web eligible for recovery.
            lock (_stateGate) { _state = _state with { UseWebWidget = true }; }
            HostDiagnostics.Write("recover.classic.failure", _id, HostDiagnostics.Error(ex));
            Trace.TraceError($"Feedboard render recovery failed: {ex}");
            // Retry on the next host request or normal activation, not an endless timer loop.
        }
    }

    public void ObserveWebRequest(long requestedAt)
    {
        lock (_publishGate)
        {
            // A delayed resource notification must not restart an acknowledged or hidden view.
            if (requestedAt <= _lastWebAckAt || requestedAt <= _lastDeactivatedAt || requestedAt <= _lastWebChoiceAt) return;
            lock (_stateGate)
            {
                if (_disposed || _isCustomizing || !_state.UseWebWidget) return;
            }
            EnsureWebHandshake(hostRequested: true);
        }
    }

    private void EnsureWebHandshake(bool hostRequested = false)
    {
        if ((!_active && !hostRequested) || _disposed || _webHandshake is not null) return;
        _webHandshake = new CancellationTokenSource();
        _ = AwaitWebHandshakeAsync(_webHandshake);
    }

    private void CancelWebHandshake()
    {
        var pending = _webHandshake;
        _webHandshake = null;
        if (pending is null) return;
        pending.Cancel();
        pending.Dispose();
    }

    private async Task AwaitWebHandshakeAsync(CancellationTokenSource pending)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(30), pending.Token);
            lock (_publishGate)
            {
                if (!ReferenceEquals(_webHandshake, pending)) return;
                CancelWebHandshake();
                RestoreClassic("web handshake timed out");
            }
        }
        catch (OperationCanceledException)
        {
        }
        catch (Exception ex)
        {
            Trace.TraceError($"Feedboard web recovery failed: {ex}");
        }
    }

    // A cold preview may omit an expanded article that is still in flight.
    private WidgetState RenderStateLocked() =>
        (_hasPartialHeadlines || _visibleFeedCount < 0) && _state.ExpandedArticleId is not null &&
        _articles.All(x => x.Id != _state.ExpandedArticleId)
            ? _state with { ExpandedArticleId = null } : _state;

    private void SendWebSnapshot()
    {
        string payload;
        lock (_stateGate)
        {
            if (_disposed || _isCustomizing || !_state.UseWebWidget) return;
            // QPC is monotonic across provider processes on this boot.
            _webRevision = Math.Max(_webRevision + 1, Stopwatch.GetTimestamp());
            payload = WidgetWebRenderer.Render(_articles, _feedErrorLabels, _visibleFeedCount, RenderStateLocked(), _updatedAt, _webRevision, _slideshowArticleId);
        }

        try
        {
            WidgetManager.GetDefault().SendMessageToContent(_id, payload);
        }
        catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or InvalidOperationException or NotSupportedException
            or NotImplementedException or ArgumentException or UnauthorizedAccessException)
        {
            // Unsupported hosts and pages still loading retain the Adaptive Card fallback.
            HostDiagnostics.Write("message.send.failure", _id, HostDiagnostics.Error(ex));
            Trace.TraceInformation($"Feedboard web snapshot not delivered: {ex.Message}");
        }
    }

    public void Dispose()
    {
        Timer? timer;
        lock (_lifecycleGate)
        {
            if (_disposed) return;
            _disposed = true;
            _disposeCts.Cancel();
            timer = _timer;
            _timer = null;
        }

        timer?.Dispose();
        lock (_publishGate)
        {
            CancelWebHandshake();
            CancelSlideshow();
        }
    }

    private void MarkArticleReadLocked(string articleId)
    {
        var readIds = _state.ReadArticleIds is not { Count: > 0 }
            ? new List<string>()
            : _state.ReadArticleIds.Where(id => !string.Equals(id, articleId, StringComparison.Ordinal)).ToList();

        readIds.Insert(0, articleId);
        if (readIds.Count > MaxRememberedReadArticles)
        {
            readIds.RemoveRange(MaxRememberedReadArticles, readIds.Count - MaxRememberedReadArticles);
        }

        _state = _state with { ReadArticleIds = readIds };
    }

    private void ToggleCustomizationSourceLocked(string feedId)
    {
        MigrateLegacyFeedSelectionLocked();
        var selected = _state.SelectedFeedIds is null
            ? new HashSet<string>(_customizationSources.Select(source => source.StableId), StringComparer.Ordinal)
            : new HashSet<string>(_state.SelectedFeedIds, StringComparer.Ordinal);

        if (!selected.Add(feedId)) selected.Remove(feedId);
        _selectionEditedDuringCustomization = true;
        InvalidatePartialHeadlinesLocked();
        _state = _state with
        {
            SelectedFeedUrls = null,
            SelectedFeedIds = selected.OrderBy(value => value, StringComparer.Ordinal).ToList()
        };
    }

    private bool SelectionMatchesLocked(IReadOnlyList<string>? selected) =>
        _state.SelectedFeedIds is null ? selected is null :
        selected is not null && _state.SelectedFeedIds.SequenceEqual(selected, StringComparer.Ordinal);

    private void InvalidatePartialHeadlinesLocked()
    {
        if (!_hasPartialHeadlines) return;
        _hasPartialHeadlines = false;
        _articles = Array.Empty<FeedArticle>();
        _feedErrorLabels = Array.Empty<string>();
        _visibleFeedCount = -1;
    }

    private void MigrateLegacyFeedSelection()
    {
        lock (_stateGate) { MigrateLegacyFeedSelectionLocked(); }
    }

    private void MigrateLegacyFeedSelectionLocked()
    {
        if (_state.SelectedFeedIds is not null || _state.SelectedFeedUrls is null) return;
        _state = _state with
        {
            SelectedFeedIds = _state.SelectedFeedUrls.Select(FeedIdentity.FromUrl)
                .Distinct(StringComparer.Ordinal).OrderBy(value => value, StringComparer.Ordinal).ToList(),
            SelectedFeedUrls = null
        };
    }

    private void PushCustomizationCard()
    {
        lock (_publishGate)
        {
            IReadOnlyList<FeedSource> sources;
            WidgetState state;
            int page;
            bool isLoading;
            bool loadFailed;
            bool choosingFeeds;
            int pageSize;
            lock (_stateGate)
            {
                if (_disposed || !_isCustomizing) return;
                sources = _customizationSources;
                state = _state;
                page = _customizationPage;
                isLoading = !_customizationSourcesLoaded;
                loadFailed = _customizationLoadFailed;
                choosingFeeds = _choosingFeeds;
                pageSize = CustomizationPageSize(_size);
            }
            CancelWebHandshake();
            CancelSlideshow();
            UpdateWidget(
                WidgetCustomizationRenderer.Render(sources, state, page, isLoading, loadFailed, pageSize, choosingFeeds),
                state);
        }
    }

    private void UpdateWidget(string template, WidgetState state)
    {
        var options = new WidgetUpdateRequestOptions(_id)
        {
            Template = template,
            Data = "{}",
            CustomState = JsonSerializer.Serialize(state)
        };
        try
        {
            WidgetManager.GetDefault().UpdateWidget(options);
            HostDiagnostics.Write("publish.accepted", _id);
        }
        catch (Exception ex)
        {
            HostDiagnostics.Write("publish.failure", _id, HostDiagnostics.Error(ex));
            throw;
        }
    }

    private static int CustomizationPageSize(WidgetSize size) => size switch
    {
        WidgetSize.Small => 1,
        WidgetSize.Large => 5,
        _ => 3
    };

    private void ClampCustomizationPageLocked()
    {
        var pageSize = CustomizationPageSize(_size);
        var totalPages = Math.Max(1, (_customizationSources.Count + pageSize - 1) / pageSize);
        _customizationPage = Math.Clamp(_customizationPage, 0, totalPages - 1);
    }

    private async Task UpdateRefreshIntervalAsync(CancellationToken cancellationToken)
    {
        var settings = await _settingsStore.LoadAsync(cancellationToken);
        var nextInterval = TimeSpan.FromMinutes(settings.RefreshIntervalMinutes);
        lock (_lifecycleGate)
        {
            if (nextInterval == _refreshInterval) return;
            _refreshInterval = nextInterval;
            var due = NextRefreshDelayLocked(DateTimeOffset.UtcNow);
            if (_refreshAfterSettings && due > SettingsCatchUpDelay) due = SettingsCatchUpDelay; // keep pending catch-up
            _timer?.Change(due, _refreshInterval);
        }
    }

    private TimeSpan NextRefreshDelayLocked(DateTimeOffset now)
    {
        if (_lastRefreshCompletedAt == DateTimeOffset.MinValue || _staleVersion != _syncedVersion) return TimeSpan.Zero;
        var elapsed = now - _lastRefreshCompletedAt;
        return elapsed >= _refreshInterval ? TimeSpan.Zero : _refreshInterval - elapsed;
    }

    private void RefreshTimerCallback()
    {
        try
        {
            bool forced, afterSettings;
            DateTimeOffset completedBefore;
            lock (_lifecycleGate)
            {
                afterSettings = _refreshAfterSettings;
                forced = _staleVersion != _syncedVersion || afterSettings;
                _refreshAfterSettings = false; // consumed by this tick; re-armed below if the refresh fails
                completedBefore = _lastRefreshCompletedAt;
            }
            // A forced refresh must queue behind a running one that may hold the old selection.
            RefreshAsync(waitForTurn: forced, CancellationToken.None).GetAwaiter().GetResult();
            if (!afterSettings) return;
            lock (_lifecycleGate)
            {
                if (_disposed || _lastRefreshCompletedAt != completedBefore) return;
                _refreshAfterSettings = true;
                _timer?.Change(SettingsCatchUpDelay, _refreshInterval);
            }
        }
        catch (Exception ex)
        {
            Trace.TraceError($"Feedboard timer refresh failed: {ex}");
        }
    }

    private static WidgetState ParseState(string customState)
    {
        if (string.IsNullOrWhiteSpace(customState)) return new WidgetState();

        try
        {
            return JsonSerializer.Deserialize<WidgetState>(customState) ?? new WidgetState();
        }
        catch (JsonException)
        {
            return new WidgetState();
        }
    }
}
