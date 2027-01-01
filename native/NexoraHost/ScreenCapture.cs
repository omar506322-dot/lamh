using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Security.Cryptography;
using Windows.Foundation.Metadata;
using Windows.Graphics;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;
using WinRT;
using static Nexora.Host.Native;

namespace Nexora.Host;

/// <summary>Raw BGRA pixels of a screen rectangle in physical desktop coordinates.</summary>
sealed record Picture(byte[] Pixels, int Width, int Height, Rect Source)
{
    public Picture Crop(Rect screen)
    {
        var part = Source.Intersect(screen);
        if (part.Area == 0) throw new RpcException(ErrorCode.InvalidParams, "the region is outside the captured area");
        // Clamped because a window may report bounds a pixel larger than the frame that was captured.
        int x = Math.Min(part.X - Source.X, Width - 1), y = Math.Min(part.Y - Source.Y, Height - 1);
        int w = Math.Min(part.Width, Width - x), h = Math.Min(part.Height, Height - y);
        var cropped = new byte[w * h * 4];
        for (var row = 0; row < h; row++) System.Buffer.BlockCopy(Pixels, ((y + row) * Width + x) * 4, cropped, row * w * 4, w * 4);
        return new Picture(cropped, w, h, new Rect(Source.X + x, Source.Y + y, w, h));
    }

    public SoftwareBitmap ToBitmap() => SoftwareBitmap.CreateCopyFromBuffer(Pixels.AsBuffer(), BitmapPixelFormat.Bgra8, Width, Height, BitmapAlphaMode.Ignore);
}

/// <summary>
/// Windows.Graphics.Capture rather than DXGI duplication: it can capture one window even when others cover it (so the
/// NEXORA overlay never appears in what the model sees), it survives GPU and mode changes, and it does not compete for the
/// single duplication slot per output.
/// </summary>
sealed class ScreenCapture
{
    readonly Lock _lock = new();
    IDirect3DDevice? _device;

    public IDirect3DDevice Device()
    {
        lock (_lock) return _device ??= CreateDevice();
    }

    /// <summary>A removed GPU (driver update, TDR) invalidates the device; the next capture makes a new one.</summary>
    public void ResetDevice() { lock (_lock) _device = null; }

    static IDirect3DDevice CreateDevice()
    {
        const uint bgra = 0x20;
        nint device = 0, context = 0;
        if (D3D11CreateDevice(0, 1, 0, bgra, 0, 0, 7, out device, out _, out context) < 0)
            Marshal.ThrowExceptionForHR(D3D11CreateDevice(0, 5, 0, bgra, 0, 0, 7, out device, out _, out context)); // WARP
        nint dxgi = 0, inspectable = 0;
        try
        {
            var iid = new Guid("54ec77fa-1377-44e6-8c32-88fd5f44c84c"); // IDXGIDevice
            Marshal.ThrowExceptionForHR(Marshal.QueryInterface(device, in iid, out dxgi));
            Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi, out inspectable));
            return MarshalInterface<IDirect3DDevice>.FromAbi(inspectable);
        }
        finally
        {
            foreach (var p in (nint[])[inspectable, dxgi, context, device]) if (p != 0) Marshal.Release(p);
        }
    }

    public static GraphicsCaptureSession Session(Direct3D11CaptureFramePool pool, GraphicsCaptureItem item)
    {
        var session = pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled = false;
        // Otherwise Windows flashes a yellow frame around everything we look at.
        if (ApiInformation.IsPropertyPresent("Windows.Graphics.Capture.GraphicsCaptureSession", "IsBorderRequired")) session.IsBorderRequired = false;
        return session;
    }

    public Picture Window(nint hwnd)
    {
        if (IsIconic(hwnd)) throw new RpcException(ErrorCode.Failed, "the window is minimised");
        try
        {
            var item = GraphicsCaptureItem.TryCreateFromWindowId(new Windows.UI.WindowId { Value = (ulong)hwnd }) ?? throw new RpcException(ErrorCode.Failed, "this window cannot be captured");
            var bounds = VisibleBounds(hwnd);
            return Grab(item, bounds.X, bounds.Y);
        }
        catch (Exception e) when (e is RpcException or COMException or ArgumentException)
        {
            if (Painted(hwnd) is { } picture) return picture;
            throw;
        }
    }

    /// <summary>Asks the window to draw itself into a picture: for when Windows hands out none.</summary>
    static Picture? Painted(nint hwnd)
    {
        if (!GetWindowRect(hwnd, out var r) || r.Right <= r.Left || r.Bottom <= r.Top) return null;
        int w = r.Right - r.Left, h = r.Bottom - r.Top;
        nint screen = GetWindowDC(hwnd), dc = CreateCompatibleDC(screen), bitmap = CreateCompatibleBitmap(screen, w, h), before = SelectObject(dc, bitmap);
        try
        {
            const uint fullContent = 2;
            var painted = PrintWindow(hwnd, dc, fullContent);
            SelectObject(dc, before);
            var pixels = new byte[w * h * 4];
            // BITMAPINFOHEADER: size, width, height (negative: top row first), 1 plane of 32 bits, uncompressed.
            return painted && GetDIBits(dc, bitmap, 0, (uint)h, pixels, [40, w, -h, 1 | 32 << 16, 0, 0, 0, 0, 0, 0, 0], 0) != 0 ? new Picture(pixels, w, h, new Rect(r.Left, r.Top, w, h)) : null;
        }
        finally
        {
            DeleteDC(dc);
            DeleteObject(bitmap);
            ReleaseDC(hwnd, screen);
        }
    }

    public Picture Monitor(nint monitor, Rect bounds)
    {
        var item = GraphicsCaptureItem.TryCreateFromDisplayId(new DisplayId { Value = (ulong)monitor }) ?? throw new RpcException(ErrorCode.Failed, "this screen cannot be captured");
        return Grab(item, bounds.X, bounds.Y);
    }

    /// <summary>windowId wins, a region picks its monitor, otherwise the monitor with the active window.</summary>
    public Picture Take(nint? hwnd, Rect? region)
    {
        if (hwnd is { } window)
        {
            var picture = Window(window);
            return region is { } r ? picture.Crop(r) : picture;
        }
        nint monitor;
        if (region is { } wanted)
        {
            var native = new RECT { Left = wanted.X, Top = wanted.Y, Right = wanted.Right, Bottom = wanted.Bottom };
            monitor = MonitorFromRect(ref native, 2);
        }
        else monitor = MonitorFromWindow(GetForegroundWindow(), 1);
        var info = WindowManager.Monitors().FirstOrDefault(m => m.Handle == monitor);
        if (info.Handle == 0) throw new RpcException(ErrorCode.NotFound, "no screen is available");
        var full = Monitor(info.Handle, info.Bounds);
        return region is { } part ? full.Crop(part) : full;
    }

    Picture Grab(GraphicsCaptureItem item, int x, int y)
    {
        try
        {
            using var pool = Direct3D11CaptureFramePool.CreateFreeThreaded(Device(), DirectXPixelFormat.B8G8R8A8UIntNormalized, 1, item.Size);
            using var session = Session(pool, item);
            using var arrived = new ManualResetEventSlim();
            pool.FrameArrived += (_, _) => { try { arrived.Set(); } catch (ObjectDisposedException) { } };
            session.StartCapture();
            if (!arrived.Wait(2000)) throw new RpcException(ErrorCode.Timeout, "no picture arrived from Windows");
            using var frame = pool.TryGetNextFrame();
            return ToPicture(frame, x, y);
        }
        catch (COMException) { ResetDevice(); throw; }
    }

    public static Picture ToPicture(Direct3D11CaptureFrame frame, int x, int y)
    {
        using var bitmap = SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface, BitmapAlphaMode.Ignore).AsTask().GetAwaiter().GetResult();
        var pixels = new byte[bitmap.PixelWidth * bitmap.PixelHeight * 4];
        bitmap.CopyToBuffer(pixels.AsBuffer());
        return new Picture(pixels, bitmap.PixelWidth, bitmap.PixelHeight, new Rect(x, y, bitmap.PixelWidth, bitmap.PixelHeight));
    }

    public static (byte[] Jpeg, int Width, int Height) Encode(Picture picture, int maxWidth, int quality)
    {
        var width = Math.Min(picture.Width, maxWidth);
        var height = Math.Max(1, (int)Math.Round(picture.Height * (double)width / picture.Width));
        using var stream = new InMemoryRandomAccessStream();
        using var bitmap = picture.ToBitmap();
        var options = new BitmapPropertySet { ["ImageQuality"] = new BitmapTypedValue(quality / 100f, Windows.Foundation.PropertyType.Single) };
        var encoder = BitmapEncoder.CreateAsync(BitmapEncoder.JpegEncoderId, stream, options).AsTask().GetAwaiter().GetResult();
        encoder.SetSoftwareBitmap(bitmap);
        if (width != picture.Width)
        {
            encoder.BitmapTransform.ScaledWidth = (uint)width;
            encoder.BitmapTransform.ScaledHeight = (uint)height;
            encoder.BitmapTransform.InterpolationMode = BitmapInterpolationMode.Fant;
        }
        encoder.FlushAsync().AsTask().GetAwaiter().GetResult();
        var bytes = new byte[stream.Size];
        using var reader = new DataReader(stream.GetInputStreamAt(0));
        reader.LoadAsync((uint)bytes.Length).AsTask().GetAwaiter().GetResult();
        reader.ReadBytes(bytes);
        return (bytes, width, height);
    }

    /// <summary>Equal for pictures that look the same; built from the coarse image so a blinking caret does not change it.</summary>
    public static string Hash(Picture picture) =>
        Convert.ToHexStringLower(SHA256.HashData([.. TileDiff.Downscale(picture.Pixels, picture.Width, picture.Height, 64, 36).Select(v => (byte)(v >> 3))]))[..16];
}
