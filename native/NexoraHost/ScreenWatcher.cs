using Windows.Foundation.Metadata;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using static Nexora.Host.Native;

namespace Nexora.Host;

/// <summary>Follows the monitor with the active window and reports meaningful visual changes against the last reported picture.</summary>
sealed class ScreenWatcher(ScreenCapture capture, Action<double, List<Rect>> onChanged)
{
    readonly Lock _lock = new();
    CancellationTokenSource? _stop;

    public void Set(bool enabled, int intervalMs)
    {
        lock (_lock)
        {
            _stop?.Cancel();
            _stop = null;
            if (!enabled) return;
            _stop = new CancellationTokenSource();
            var token = _stop.Token;
            new Thread(() => Run(intervalMs, token)) { IsBackground = true, Name = "screen-watch", Priority = ThreadPriority.BelowNormal }.Start();
        }
    }

    void Run(int intervalMs, CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try { WatchOneMonitor(intervalMs, stop); }
            catch (Exception e)
            {
                Console.Error.WriteLine($"screen watch: {e.Message}");
                capture.ResetDevice();
                stop.WaitHandle.WaitOne(2000);
            }
        }
    }

    void WatchOneMonitor(int intervalMs, CancellationToken stop)
    {
        var handle = CurrentMonitor();
        var monitor = WindowManager.Monitors().FirstOrDefault(m => m.Handle == handle);
        // Locked or switched-off screens have nothing to watch.
        if (monitor.Handle == 0) { stop.WaitHandle.WaitOne(1000); return; }
        var item = GraphicsCaptureItem.TryCreateFromDisplayId(new Windows.Graphics.DisplayId { Value = (ulong)monitor.Handle }) ?? throw new InvalidOperationException("this screen cannot be captured");
        using var pool = Direct3D11CaptureFramePool.CreateFreeThreaded(capture.Device(), DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, item.Size);
        using var session = ScreenCapture.Session(pool, item);
        // The compositor then copies a few frames per second instead of every refresh.
        if (ApiInformation.IsPropertyPresent("Windows.Graphics.Capture.GraphicsCaptureSession", "MinUpdateInterval")) session.MinUpdateInterval = TimeSpan.FromMilliseconds(intervalMs / 2.0);
        var latestLock = new Lock();
        Direct3D11CaptureFrame? latest = null;
        var closed = false;
        pool.FrameArrived += (p, _) =>
        {
            lock (latestLock)
            {
                if (closed) return;
                var next = p.TryGetNextFrame();
                if (next is null) return;
                latest?.Dispose();
                latest = next;
            }
        };
        session.StartCapture();
        byte[]? baseline = null;
        List<Rect> previousOverlays = [];
        try
        {
            while (!stop.WaitHandle.WaitOne(intervalMs) && CurrentMonitor() is var now && (now == handle || now == 0))
            {
                Direct3D11CaptureFrame? frame;
                lock (latestLock) (frame, latest) = (latest, null);
                if (frame is null) continue;
                byte[] picture;
                using (frame) { var p = ScreenCapture.ToPicture(frame, monitor.Bounds.X, monitor.Bounds.Y); picture = TileDiff.Downscale(p.Pixels, p.Width, p.Height); }
                if (baseline is null) { baseline = picture; continue; }

                var overlays = VisibleOverlays();
                // Both where the overlay is and where it just was, or its departure would look like a change.
                var ignored = TileDiff.TilesUnder(overlays.Concat(previousOverlays), monitor.Bounds);
                previousOverlays = overlays;
                var changed = TileDiff.ChangedTiles(baseline, picture, ignored);
                if (!TileDiff.IsMeaningful(changed)) continue;
                baseline = picture;
                onChanged(Math.Round((double)changed.Count(c => c) / changed.Length, 4), TileDiff.Regions(changed, monitor.Bounds));
            }
        }
        finally { lock (latestLock) { closed = true; latest?.Dispose(); } }
    }

    static nint CurrentMonitor() => MonitorFromWindow(GetForegroundWindow(), 1);

    /// <summary>
    /// NEXORA's own windows that Windows would include in the capture. One that covers most of the screen cannot be masked
    /// without going blind; such a window has to opt out of capture (setContentProtection), and then it is not in here.
    /// </summary>
    static List<Rect> VisibleOverlays()
    {
        const double maxShare = 0.4;
        var screen = InputInjector.VirtualScreen;
        var rects = new List<Rect>();
        EnumWindows((hwnd, _) =>
        {
            if (!IsWindowVisible(hwnd) || !WindowManager.IsOverlay(hwnd)) return true;
            if (GetWindowDisplayAffinity(hwnd, out var affinity) && affinity == 0x11) return true; // WDA_EXCLUDEFROMCAPTURE
            GetWindowRect(hwnd, out var r);
            if (r.ToRect().Area < screen.Area * maxShare) rects.Add(r.ToRect());
            return true;
        }, 0);
        return rects;
    }
}
