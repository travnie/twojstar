using Feedboard.Interop;
using Feedboard.Widgets;
using Microsoft.Windows.Widgets.Providers;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using Windows.Storage.Streams;

namespace Feedboard;

[ComVisible(true)]
[ComDefaultInterface(typeof(IWidgetProvider))]
[Guid("6890AE95-9824-4DD2-BF3B-B0E3724639F2")]
public sealed class WidgetProvider : IWidgetProvider, IWidgetProvider2, IWidgetResourceProvider, IWidgetProviderMessage
{
    private static readonly ConcurrentDictionary<string, FeedWidget> Widgets = new();
    private static readonly object LifecycleGate = new();
    private static int _recovered;

    public WidgetProvider() => RecoverRunningWidgets();

    public void CreateWidget(WidgetContext widgetContext)
    {
        RecoverRunningWidgets();
        if (!string.Equals(widgetContext.DefinitionId, FeedWidget.DefinitionId, StringComparison.Ordinal))
        {
            throw new InvalidOperationException($"Unknown widget definition: {widgetContext.DefinitionId}");
        }

        FeedWidget widget;
        lock (LifecycleGate)
        {
            widget = new FeedWidget(widgetContext.Id, string.Empty, widgetContext.Size);
            Widgets[widgetContext.Id] = widget;
        }

        widget.PushCurrentCard();
        _ = widget.RefreshAsync();
    }

    public void DeleteWidget(string widgetId, string _) => RemoveAndDispose(widgetId);

    public void OnActionInvoked(WidgetActionInvokedArgs actionInvokedArgs)
    {
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(actionInvokedArgs.WidgetContext.Id, out var widget))
        {
            widget.OnActionInvoked(actionInvokedArgs);
        }
    }

    public void OnResourceRequested(WidgetResourceRequestedArgs args)
    {
        if (!string.Equals(args.Request.Uri, WidgetWebRenderer.Url, StringComparison.Ordinal)) return;
        var content = RandomAccessStreamReference.CreateFromUri(new Uri("ms-appx:///Assets/Widget.html"));
        var response = new WidgetResourceResponse(content, "OK", 200);
        response.Headers.Add("Content-Type", "text/html; charset=utf-8");
        response.Headers.Add("Cache-Control", "no-store");
        args.Response = response;
    }

    public void OnMessageReceived(WidgetMessageReceivedArgs args)
    {
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(args.WidgetContext.Id, out var widget))
            widget.OnWebMessage(args.Message);
    }

    public void OnCustomizationRequested(WidgetCustomizationRequestedArgs customizationRequestedArgs)
    {
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(customizationRequestedArgs.WidgetContext.Id, out var widget))
        {
            widget.BeginCustomization();
        }
    }

    public void OnWidgetContextChanged(WidgetContextChangedArgs contextChangedArgs)
    {
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(contextChangedArgs.WidgetContext.Id, out var widget))
        {
            widget.UpdateContext(contextChangedArgs.WidgetContext.Size);
        }
    }

    public void Activate(WidgetContext widgetContext)
    {
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(widgetContext.Id, out var widget))
        {
            widget.Activate();
        }
    }

    public void Deactivate(string widgetId)
    {
        if (Widgets.TryGetValue(widgetId, out var widget))
        {
            widget.Deactivate();
        }
    }

    private static void RecoverRunningWidgets()
    {
        if (Interlocked.Exchange(ref _recovered, 1) != 0)
        {
            return;
        }

        try
        {
            var manager = WidgetManager.GetDefault();
            lock (LifecycleGate)
            {
                foreach (var info in manager.GetWidgetInfos())
                {
                    var context = info.WidgetContext;
                    if (!string.Equals(context.DefinitionId, FeedWidget.DefinitionId, StringComparison.Ordinal))
                    {
                        manager.DeleteWidget(context.Id);
                        continue;
                    }

                    Widgets.TryAdd(context.Id, new FeedWidget(context.Id, info.CustomState, context.Size));
                }
            }
        }
        catch
        {
            // The Widgets host can be unavailable during ordinary app launch.
            Interlocked.Exchange(ref _recovered, 0);
        }
    }

    private static void RemoveAndDispose(string widgetId)
    {
        FeedWidget? widget = null;
        lock (LifecycleGate)
        {
            Widgets.TryRemove(widgetId, out widget);
            if (Widgets.IsEmpty)
            {
                RegistrationManager<WidgetProvider>.RequestExit();
            }
        }

        widget?.Dispose();
    }
}
