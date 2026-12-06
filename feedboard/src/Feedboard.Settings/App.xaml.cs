using Microsoft.UI.Xaml;
using Feedboard.Widgets;

namespace Feedboard.Settings;

public partial class App : Application
{
    private Window? _window;

    public App() => InitializeComponent();

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        HostDiagnostics.Write("settings.app.start");
        _window = new MainWindow();
        _window.Activate();
        HostDiagnostics.Write("settings.window.activated");
    }
}
