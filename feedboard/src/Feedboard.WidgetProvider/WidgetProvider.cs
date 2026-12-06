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
public sealed class WidgetProvider : IWidgetProvider, IWidgetProvider2, IWidgetResourceProvider, IWidgetProviderMessage, IWidgetProviderAnalytics, IWidgetProviderErrors
{
    private static readonly ConcurrentDictionary<string, FeedWidget> Widgets = new();
    private static readonly object LifecycleGate = new();
    private static readonly HashSet<string> DeletedWidgetIds = new(StringComparer.Ordinal);
    private static readonly Queue<string> DeletedWidgetOrder = new();
    private static int _recovered;

    public WidgetProvider()
    {
        HostDiagnostics.Write("provider.created");
        RecoverRunningWidgets();
    }

    public void CreateWidget(WidgetContext widgetContext)
    {
        HostDiagnostics.Write("create", widgetContext.Id, $"size={widgetContext.Size}");
        RecoverRunningWidgets();
        if (!string.Equals(widgetContext.DefinitionId, FeedWidget.DefinitionId, StringComparison.Ordinal))
        {
            throw new InvalidOperationException($"Unknown widget definition: {widgetContext.DefinitionId}");
        }

        // Host lookup (with retry sleeps) stays outside the lifecycle gate; always done so a racing delete cannot leave a stale placeholder.
        var saved = SavedCustomState(widgetContext.Id);
        FeedWidget widget;
        lock (LifecycleGate)
        {
            if (DeletedWidgetIds.Contains(widgetContext.Id))
            {
                System.Diagnostics.Trace.TraceInformation("Feedboard ignored creation of a concurrently deleted pin.");
                return;
            }
            widget = Widgets.GetOrAdd(widgetContext.Id, id => new FeedWidget(id, saved, widgetContext.Size));
        }

        // CreateWidget is already active. The host need not send a separate Activate.
        widget.Activate();
    }

    public void DeleteWidget(string widgetId, string _) => RemoveAndDispose(widgetId);

    public void OnActionInvoked(WidgetActionInvokedArgs actionInvokedArgs)
    {
        HostDiagnostics.Write("action", actionInvokedArgs.WidgetContext.Id,
            HostDiagnostics.ActionKind(actionInvokedArgs.Verb));
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(actionInvokedArgs.WidgetContext.Id, out var widget))
        {
            widget.OnActionInvoked(actionInvokedArgs);
        }
    }

    public void OnResourceRequested(WidgetResourceRequestedArgs args)
    {
        var local = WidgetWebRenderer.IsLocalDocument(args.Request.Uri);
        HostDiagnostics.Write("resource.request", args.WidgetContext.Id, $"local={local}");
        if (!local) return;
        var requestedAt = System.Diagnostics.Stopwatch.GetTimestamp();
        var id = args.WidgetContext.Id;
        try
        {
            var content = RandomAccessStreamReference.CreateFromUri(new Uri("ms-appx:///Assets/Widget.html"));
            var response = new WidgetResourceResponse(content, "OK", 200);
            response.Headers.Add("Content-Type", "text/html; charset=utf-8");
            response.Headers.Add("Cache-Control", "no-store");
            args.Response = response;
            HostDiagnostics.Write("resource.response", id, "status=200");
        }
        catch (Exception ex)
        {
            HostDiagnostics.Write("resource.failure", id, HostDiagnostics.Error(ex));
            System.Diagnostics.Trace.TraceError($"Feedboard web resource failed: {ex}");
            ThreadPool.QueueUserWorkItem(_ =>
            {
                RecoverRunningWidgets();
                if (Widgets.TryGetValue(id, out var widget))
                    widget.RecoverFromRenderFailure(requestedAt);
            });
            return;
        }

        // A resource request proves demand even on hosts that omit Activate or error callbacks.
        // Leave the host callback before touching the publish gate.
        ThreadPool.QueueUserWorkItem(_ =>
        {
            RecoverRunningWidgets();
            if (Widgets.TryGetValue(id, out var widget))
                widget.ObserveWebRequest(requestedAt);
        });
    }

    public void OnMessageReceived(WidgetMessageReceivedArgs args)
    {
        HostDiagnostics.Write("message", args.WidgetContext.Id, HostDiagnostics.ActionKind(args.Message));
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(args.WidgetContext.Id, out var widget))
            widget.OnWebMessage(args.Message);
    }

    public void OnCustomizationRequested(WidgetCustomizationRequestedArgs customizationRequestedArgs)
    {
        HostDiagnostics.Write("customize", customizationRequestedArgs.WidgetContext.Id);
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(customizationRequestedArgs.WidgetContext.Id, out var widget))
        {
            widget.BeginCustomization();
        }
    }

    public void OnAnalyticsInfoReported(WidgetAnalyticsInfoReportedArgs args)
    {
        if (WidgetHostEvents.IsCustomizationExit(args.AnalyticsJson) &&
            Widgets.TryGetValue(args.WidgetContext.Id, out var widget))
            widget.EndCustomization();
    }

    public void OnErrorInfoReported(WidgetErrorInfoReportedArgs args)
    {
        var fatal = WidgetHostEvents.IsRenderFailure(args.ErrorJson);
        HostDiagnostics.Write("host.error", args.WidgetContext.Id, $"fatal={fatal}");
        if (!fatal) return;
        var id = args.WidgetContext.Id;
        var failedAt = System.Diagnostics.Stopwatch.GetTimestamp();
        // Copy values only. Recover and publish outside the host callback.
        ThreadPool.QueueUserWorkItem(_ =>
        {
            RecoverRunningWidgets();
            if (Widgets.TryGetValue(id, out var widget))
                widget.RecoverFromRenderFailure(failedAt);
        });
    }

    public void OnWidgetContextChanged(WidgetContextChangedArgs contextChangedArgs)
    {
        HostDiagnostics.Write("context", contextChangedArgs.WidgetContext.Id, $"size={contextChangedArgs.WidgetContext.Size}");
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(contextChangedArgs.WidgetContext.Id, out var widget))
        {
            widget.UpdateContext(contextChangedArgs.WidgetContext.Size);
        }
    }

    public void Activate(WidgetContext widgetContext)
    {
        HostDiagnostics.Write("activate", widgetContext.Id, $"size={widgetContext.Size}");
        RecoverRunningWidgets();
        if (Widgets.TryGetValue(widgetContext.Id, out var widget))
        {
            widget.Activate();
        }
    }

    public void Deactivate(string widgetId)
    {
        HostDiagnostics.Write("deactivate", widgetId);
        if (Widgets.TryGetValue(widgetId, out var widget))
        {
            widget.Deactivate();
        }
    }

    internal static void NotifyStoreChanged()
    {
        foreach (var widget in Widgets.Values)
            widget.OnStoreChanged();
    }

    private static void RecoverRunningWidgets()
    {
        lock (LifecycleGate)
        {
            if (_recovered != 0) return;
            _recovered = 1;
            try
            {
                foreach (var info in WidgetManager.GetDefault().GetWidgetInfos())
                {
                    var context = info.WidgetContext;
                    if (!string.Equals(context.DefinitionId, FeedWidget.DefinitionId, StringComparison.Ordinal) ||
                        DeletedWidgetIds.Contains(context.Id)) continue;
                    var legacy = WidgetWebRenderer.IsLegacyTemplate(info.Template);
                    HostDiagnostics.Write("recover.pin", context.Id, $"size={context.Size} legacy={legacy} stateLength={info.CustomState?.Length ?? 0}");
                    if (Widgets.ContainsKey(context.Id)) continue;
                    var widget = new FeedWidget(context.Id, info.CustomState, context.Size);
                    if (Widgets.TryAdd(context.Id, widget) && legacy)
                    {
                        var recoveredAt = System.Diagnostics.Stopwatch.GetTimestamp();
                        ThreadPool.QueueUserWorkItem(_ => widget.RecoverLegacyWebPin(recoveredAt));
                    }
                }
            }
            catch (Exception ex)
            {
                HostDiagnostics.Write("recover.failure", detail: HostDiagnostics.Error(ex));
                System.Diagnostics.Trace.TraceWarning($"Feedboard widget recovery failed: {ex.Message}");
                _recovered = 0;
            }
        }
    }

    // Recovery may have failed before this pin was enumerated; keep the host's saved state when available.
    private static string SavedCustomState(string widgetId)
    {
        // Never fall back to defaults: they would be persisted over the pin's saved state.
        // Retry briefly for host hiccups at boot, then fail creation.
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                var info = WidgetManager.GetDefault().GetWidgetInfo(widgetId);
                if (info is not null) return info.CustomState ?? string.Empty;
                if (attempt >= 3) throw new InvalidOperationException("Widget host has no info for this widget.");
            }
            catch (Exception ex) when (attempt < 3)
            {
                System.Diagnostics.Trace.TraceWarning($"Feedboard widget info lookup failed (attempt {attempt}): {ex.Message}");
            }
            Thread.Sleep(100 * attempt);
        }
    }

    private static void RemoveAndDispose(string widgetId)
    {
        HostDiagnostics.Write("delete", widgetId);
        FeedWidget? widget = null;
        lock (LifecycleGate)
        {
            if (DeletedWidgetIds.Add(widgetId))
            {
                DeletedWidgetOrder.Enqueue(widgetId);
                if (DeletedWidgetOrder.Count > 512)
                    DeletedWidgetIds.Remove(DeletedWidgetOrder.Dequeue());
            }
            Widgets.TryRemove(widgetId, out widget);
            if (Widgets.IsEmpty)
            {
                RegistrationManager<WidgetProvider>.RequestExit();
            }
        }

        widget?.Dispose();
    }
}
