using Feedboard.Models;
using Microsoft.Windows.Widgets;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Feedboard.Widgets;

public static class WidgetCardRenderer
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = false
    };

    public static string Render(
        IReadOnlyList<FeedArticle> articles,
        IReadOnlyList<string> feedErrorLabels,
        int visibleFeedCount,
        WidgetState state,
        DateTimeOffset updatedAt, string? slideshowArticleId = null)
    {
        // WidgetContext.Size can report Medium for a physically Small pin.
        // The host chooses the actual viewport variant during template expansion.
        var body = new JsonArray();
        var regular = Header(updatedAt, state.ExpandedArticleId is not null, state.UseWebWidget, feedErrorLabels.Count);
        regular["$when"] = "${!$host.isSettingsPayload}";
        body.Add(regular);
        var settings = WidgetSettingsAction.ForHost("Settings");
        var customize = Execute("customize:open", "Customize", "Customize Feedboard");
        customize["$when"] = "${$host.isUserContextAuthenticated}";
        settings.Add(customize);
        body.Add(new JsonObject
        {
            ["type"] = "ActionSet",
            ["$when"] = "${$host.isSettingsPayload}",
            ["actions"] = settings
        });

        foreach (var size in new[] { WidgetSize.Small, WidgetSize.Medium, WidgetSize.Large })
        {
            var condition = size switch
            {
                WidgetSize.Small => "${!$host.isSettingsPayload && $host.widgetSize==\"small\"}",
                WidgetSize.Large => "${!$host.isSettingsPayload && $host.widgetSize==\"large\"}",
                _ => "${!$host.isSettingsPayload && $host.widgetSize!=\"small\" && $host.widgetSize!=\"large\"}"
            };
            // The Windows host clips oversized containers as a unit. Keep rows independent.
            foreach (var item in RenderRows(articles, feedErrorLabels, visibleFeedCount, state, size, slideshowArticleId))
            {
                var row = item!.DeepClone().AsObject();
                row["$when"] = condition;
                body.Add(row);
            }
        }

        var card = new JsonObject
        {
            ["type"] = "AdaptiveCard",
            ["$schema"] = "https://adaptivecards.io/schemas/adaptive-card.json",
            ["version"] = "1.6",
            ["body"] = body
        };

        if (state.UseWebWidget)
            card["metadata"] = new JsonObject { ["webUrl"] = WidgetWebRenderer.Url };

        return card.ToJsonString(JsonOptions);
    }

    private static JsonArray RenderRows(
        IReadOnlyList<FeedArticle> articles, IReadOnlyList<string> feedErrorLabels,
        int visibleFeedCount, WidgetState state, WidgetSize size, string? slideshowArticleId)
    {
        var profile = LayoutProfile.For(size);
        if (state.SlideshowEnabled && articles.Count > 0)
            return RenderSlide(articles, feedErrorLabels, state, size, slideshowArticleId);
        var readIds = state.ReadArticleIds is null
            ? null
            : new HashSet<string>(state.ReadArticleIds, StringComparer.Ordinal);
        var articleLimit = state.ExpandedArticleId is null
            ? profile.ArticleLimit
            : profile.ExpandedArticleLimit;
        // Compact cards keep the retry count in the header instead of spending a row on it.
        if (feedErrorLabels.Count > 0 && size == WidgetSize.Large)
            articleLimit = Math.Max(1, articleLimit - 1);
        var visibleArticles = articles
            .OrderBy(article => state.ExpandedArticleId == article.Id ? 0 : 1)
            .ThenBy(article => readIds?.Contains(article.Id) == true ? 1 : 0)
            .ThenByDescending(article => article.Published ?? DateTimeOffset.MinValue)
            .Take(articleLimit)
            .ToList();
        var body = new JsonArray();

        if (visibleArticles.Count == 0)
        {
            body.Add(EmptyState(feedErrorLabels.Count, visibleFeedCount, size));
        }
        else
        {
            foreach (var article in visibleArticles)
            {
                body.Add(ArticleRow(
                    article,
                    state.ExpandedArticleId == article.Id,
                    readIds?.Contains(article.Id) == true,
                    profile.ShowThumbnails,
                    size == WidgetSize.Large,
                    profile.TitleLines,
                    profile.SummaryLines));
            }
        }

        if (feedErrorLabels.Count > 0 && visibleArticles.Count > 0 && size == WidgetSize.Large)
        {
            body.Add(ErrorStatus(feedErrorLabels, size));
        }

        return body;
    }

    private static JsonArray RenderSlide(IReadOnlyList<FeedArticle> articles,
        IReadOnlyList<string> errors, WidgetState state, WidgetSize size, string? slideId)
    {
        var slides = Slideshow.Order(articles, state);
        var expanded = state.ExpandedArticleId is not null;
        var index = Slideshow.IndexOf(slides, expanded ? state.ExpandedArticleId : slideId);
        var article = slides[index];
        var small = size == WidgetSize.Small;
        var body = new JsonArray
        {
            ArticleRow(article, expanded, state.ReadArticleIds?.Contains(article.Id) == true,
                !small, !small, small ? 2 : 3, small ? (expanded ? 1 : 0) : size == WidgetSize.Large ? 4 : 2,
                slideshowPreview: true)
        };
        if (!expanded)
        {
            if (!small) body.Add(new JsonObject
            {
                ["type"] = "TextBlock", ["text"] = $"{index + 1} / {slides.Count}",
                ["size"] = "Small", ["isSubtle"] = true, ["spacing"] = "None",
                ["horizontalAlignment"] = "Center"
            });
            if (slides.Count > 1)
                body.Add(new JsonObject
                {
                    ["type"] = "ActionSet",
                    ["spacing"] = "None",
                    ["actions"] = new JsonArray
                    {
                        Execute("slide:prev", "←", "Previous article"),
                        Execute("slide:pause", state.SlideshowPaused ? "▶" : "Ⅱ",
                            state.SlideshowPaused ? "Resume slideshow" : "Pause slideshow"),
                        Execute("slide:next", "→", "Next article")
                    }
                });
        }
        if (!small && size == WidgetSize.Large && errors.Count > 0) body.Add(ErrorStatus(errors, size));
        return body;
    }

    private static JsonObject EmptyState(int feedErrorCount, int visibleFeedCount, WidgetSize size)
    {
        var isLoading = visibleFeedCount < 0;
        var noFeeds = visibleFeedCount == 0;
        var allFeedsRetrying = visibleFeedCount > 0 && feedErrorCount >= visibleFeedCount;
        string title;
        string detail;
        string icon;
        if (isLoading)
        {
            title = "Loading headlines";
            detail = size == WidgetSize.Small ? "Fetching your feeds…" : "Fetching your feeds in the background.";
            icon = "↻";
        }
        else if (noFeeds)
        {
            title = "Your Feedboard is empty";
            detail = size == WidgetSize.Small
                ? "Add a feed in Feedboard."
                : "Add or import a feed in the Feedboard app to start seeing headlines here.";
            icon = "◌";
        }
        else if (allFeedsRetrying)
        {
            title = "Feeds are taking a break";
            detail = size == WidgetSize.Small
                ? "We'll retry automatically."
                : "Cached headlines aren't available yet. Feedboard will retry automatically.";
            icon = "⚠";
        }
        else
        {
            title = "No headlines right now";
            detail = size == WidgetSize.Small
                ? "Check back after the next refresh."
                : "Your feeds are configured and healthy. Check back after the next refresh.";
            icon = "◌";
        }

        if (size == WidgetSize.Small)
            return new JsonObject
            {
                ["type"] = "TextBlock",
                ["text"] = title,
                ["weight"] = "Bolder",
                ["horizontalAlignment"] = "Center",
                ["wrap"] = true,
                ["maxLines"] = 2,
                ["spacing"] = "Small"
            };

        return new JsonObject
        {
            ["type"] = "Container",
            ["spacing"] = "Medium",
            ["items"] = new JsonArray
            {
                new JsonObject
                {
                    ["type"] = "TextBlock",
                    ["text"] = icon,
                    ["size"] = "Large",
                    ["horizontalAlignment"] = "Center",
                    ["spacing"] = "Small"
                },
                new JsonObject
                {
                    ["type"] = "TextBlock",
                    ["text"] = title,
                    ["weight"] = "Bolder",
                    ["horizontalAlignment"] = "Center",
                    ["wrap"] = true,
                    ["spacing"] = "Small"
                },
                new JsonObject
                {
                    ["type"] = "TextBlock",
                    ["text"] = detail,
                    ["isSubtle"] = true,
                    ["size"] = "Small",
                    ["horizontalAlignment"] = "Center",
                    ["wrap"] = true,
                    ["spacing"] = "Small"
                }
            }
        };
    }

    private static JsonObject ErrorStatus(IReadOnlyList<string> feedErrorLabels, WidgetSize size)
    {
        var text = size == WidgetSize.Small
            ? $"⚠ {feedErrorLabels.Count} feed{(feedErrorLabels.Count == 1 ? "" : "s")} retrying"
            : $"⚠ Retrying: {string.Join(", ", feedErrorLabels.Take(2))}{(feedErrorLabels.Count > 2 ? $" +{feedErrorLabels.Count - 2}" : string.Empty)}";
        return new JsonObject
        {
            ["type"] = "TextBlock",
            ["text"] = text,
            ["size"] = "Small",
            ["isSubtle"] = true,
            ["wrap"] = false,
            ["maxLines"] = 1,
            ["spacing"] = "Small"
        };
    }

    private static JsonObject Header(DateTimeOffset updatedAt, bool expanded, bool useWebWidget, int errors)
    {
        var layout = Execute("layout", useWebWidget ? "Classic" : "Web",
            useWebWidget ? "Return to classic layout" : "Try web layout");
        if (!useWebWidget) layout["$when"] = "${$host.isWebSupported}";
        var headerActions = new JsonArray
        {
            expanded
                ? Execute("collapse", "\u2190", "Back to headlines")
                : Execute("refresh", "\u21bb", $"Refresh feeds (last updated {updatedAt.LocalDateTime:HH:mm})")
        };
        WidgetSettingsAction.AppendTo(headerActions, "\u2699", customize: true);
        headerActions.Add(layout);
        var actions = new JsonObject
        {
            ["type"] = "ActionSet",
            ["spacing"] = "None",
            ["actions"] = headerActions
        };
        return new JsonObject
        {
            ["type"] = "ColumnSet",
            ["spacing"] = "None",
            ["columns"] = new JsonArray
            {
                new JsonObject
                {
                    ["type"] = "Column",
                    ["width"] = "stretch",
                    ["verticalContentAlignment"] = "Center",
                    ["items"] = new JsonArray
                    {
                        new JsonObject
                        {
                            ["type"] = "TextBlock",
                            ["text"] = updatedAt.LocalDateTime.ToString("HH:mm") + (errors > 0 ? $" · ⚠{errors}" : ""),
                            ["isSubtle"] = true,
                            ["size"] = "Small"
                        }
                    }
                },
                new JsonObject
                {
                    ["type"] = "Column",
                    ["width"] = "auto",
                    ["spacing"] = "Small",
                    ["items"] = new JsonArray { actions }
                }
            }
        };
    }

    private static JsonObject Execute(string verb, string title, string tooltip) => new()
    {
        ["type"] = "Action.Execute",
        ["verb"] = verb,
        ["title"] = title,
        ["tooltip"] = tooltip
    };

    private static JsonObject ArticleRow(
        FeedArticle article,
        bool expanded,
        bool isRead,
        bool showThumbnail,
        bool showMetadata,
        int titleLines,
        int summaryLines, bool slideshowPreview = false)
    {
        var hasThumbnail = showThumbnail && !string.IsNullOrWhiteSpace(article.ThumbnailUrl);
        var imageUrl = hasThumbnail ? article.ThumbnailUrl : article.FaviconUrl;
        // Bold titles distinguish unread articles without a dedicated marker column.
        var columns = new JsonArray();
        if (!string.IsNullOrWhiteSpace(imageUrl))
        {
            var image = new JsonObject
            {
                ["type"] = "Image",
                ["url"] = imageUrl,
                ["width"] = hasThumbnail ? (slideshowPreview ? "80px" : "24px") : "16px",
                ["height"] = hasThumbnail ? (slideshowPreview ? "56px" : "24px") : "16px",
                ["style"] = "Default",
                ["altText"] = hasThumbnail
                    ? $"Thumbnail for {article.Title}"
                    : $"{article.FeedTitle} feed icon"
            };
            columns.Add(new JsonObject
            {
                ["type"] = "Column",
                ["width"] = "auto",
                ["verticalContentAlignment"] = "Center",
                ["items"] = new JsonArray { image }
            });
        }

        var textItems = new JsonArray
        {
            new JsonObject
            {
                ["type"] = "TextBlock",
                ["text"] = article.Title,
                ["weight"] = isRead ? "Default" : "Bolder",
                ["isSubtle"] = isRead,
                ["wrap"] = true,
                ["maxLines"] = expanded && showMetadata ? Math.Max(2, titleLines + 1) : titleLines
            }
        };
        if (showMetadata || expanded)
        {
            textItems.Add(new JsonObject
            {
                ["type"] = "TextBlock",
                ["text"] = Meta(article),
                ["isSubtle"] = true,
                ["size"] = "Small",
                ["spacing"] = "None",
                ["wrap"] = true,
                ["maxLines"] = 1
            });
        }
        columns.Add(new JsonObject
        {
            ["type"] = "Column",
            ["width"] = "stretch",
            ["spacing"] = "Small",
            ["items"] = textItems
        });

        var rowItems = new JsonArray
        {
            new JsonObject
            {
                ["type"] = "ColumnSet",
                ["spacing"] = "None",
                ["columns"] = columns
            }
        };

        if ((expanded || slideshowPreview) && summaryLines > 0 && !string.IsNullOrWhiteSpace(article.Summary))
        {
            rowItems.Add(new JsonObject
            {
                ["type"] = "TextBlock",
                ["text"] = article.Summary,
                ["wrap"] = true,
                ["maxLines"] = summaryLines,
                ["spacing"] = "Small"
            });
        }

        return new JsonObject
        {
            ["type"] = "Container",
            ["spacing"] = "Small",
            ["items"] = rowItems,
            ["selectAction"] = new JsonObject
            {
                ["type"] = "Action.Execute",
                ["verb"] = expanded ? $"open:{article.Id}" : $"expand:{article.Id}",
                ["title"] = expanded
                    ? $"Open {article.Title}"
                    : $"Show details for {article.Title}"
            }
        };
    }

    private static string Meta(FeedArticle article)
    {
        var date = article.Published?.LocalDateTime.ToString("dd MMM HH:mm");
        return string.IsNullOrWhiteSpace(date) ? article.FeedTitle : $"{article.FeedTitle} · {date}";
    }

    private sealed record LayoutProfile(
        int ArticleLimit,
        int ExpandedArticleLimit,
        bool ShowThumbnails,
        int TitleLines,
        int SummaryLines)
    {
        public static LayoutProfile For(WidgetSize size) => size switch
        {
            WidgetSize.Small => new LayoutProfile(2, 1, false, 1, 1),
            WidgetSize.Medium => new LayoutProfile(8, 5, false, 1, 3),
            WidgetSize.Large => new LayoutProfile(9, 6, true, 1, 4),
            _ => new LayoutProfile(8, 5, false, 1, 3)
        };
    }
}
