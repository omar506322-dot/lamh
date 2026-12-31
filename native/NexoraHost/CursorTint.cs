using System.Runtime.InteropServices;

namespace Nexora.Host;

/// <summary>
/// While the assistant holds the mouse, the Windows cursor itself wears the app's colour, so it is always clear whose
/// hand is on it. The user's own cursors are recoloured in memory only: size, shape and hot spot stay, and nothing is
/// written to the registry, so SPI_SETCURSORS brings the originals back.
/// </summary>
sealed class CursorTint : IDisposable
{
    const int LingerMs = 1200;
    // Arrow, text, cross, four resize directions, move, hand. The busy cursors are animated and "not allowed" is red for a reason: both stay.
    static readonly uint[] Ids = [32512, 32513, 32515, 32642, 32643, 32644, 32645, 32646, 32649];

    readonly Lock _lock = new();
    readonly System.Threading.Timer _end;
    bool _on;

    public CursorTint() => _end = new System.Threading.Timer(_ => Hide());

    /// <summary>Call for every action; the colour stays a moment after the last one.</summary>
    public void Show()
    {
        lock (_lock)
        {
            _end.Change(LingerMs, Timeout.Infinite);
            if (_on) return;
            _on = true;
            foreach (var id in Ids)
            {
                var tinted = Tint(LoadCursorW(0, (nint)id));
                // Windows takes ownership of the handle it is given.
                if (tinted != 0 && !SetSystemCursor(tinted, id)) DestroyCursor(tinted);
            }
        }
    }

    public void Hide()
    {
        lock (_lock)
        {
            _end.Change(Timeout.Infinite, Timeout.Infinite);
            if (!_on) return;
            _on = false;
            Restore();
        }
    }

    /// <summary>Also used at start, in case the last run was killed while it was in control.</summary>
    public static void Restore() => SystemParametersInfoW(0x57, 0, 0, 0);

    public void Dispose() { Hide(); _end.Dispose(); }

    static unsafe nint Tint(nint cursor)
    {
        if (cursor == 0 || !GetIconInfo(cursor, out var info)) return 0;
        var dc = CreateCompatibleDC(0);
        try
        {
            if (GetObjectW(info.Mask, sizeof(BITMAP), out var size) == 0) return 0;
            int width = size.Width, height = info.Color != 0 ? size.Height : size.Height / 2;
            if (width is < 1 or > 512 || height is < 1 or > 512) return 0;

            var mask = Pixels(dc, info.Mask, width, size.Height);
            var pixels = info.Color != 0 ? Pixels(dc, info.Color, width, height) : new uint[width * height];
            if (info.Color == 0)
                // Monochrome: the upper half says what is transparent, the lower half what is white or inverted.
                for (var i = 0; i < pixels.Length; i++)
                {
                    bool transparent = (mask[i] & 0xFFFFFF) != 0, light = (mask[i + pixels.Length] & 0xFFFFFF) != 0;
                    pixels[i] = transparent && !light ? 0 : light ? 0xFFFFFFFF : 0xFF000000;
                }
            else if (Array.TrueForAll(pixels, p => p >> 24 == 0))
                for (var i = 0; i < pixels.Length; i++) pixels[i] = (mask[i] & 0xFFFFFF) != 0 ? 0 : pixels[i] | 0xFF000000;

            for (var i = 0; i < pixels.Length; i++) pixels[i] = Recolour(pixels[i]);

            var header = Header(width, height);
            var colour = CreateDIBSection(dc, ref header, 0, out var bits, 0, 0);
            if (colour == 0) return 0;
            pixels.CopyTo(new Span<uint>((void*)bits, pixels.Length));
            var blank = CreateBitmap(width, height, 1, 1, 0);
            var made = new ICONINFO { IsIcon = 0, HotX = info.HotX, HotY = info.HotY, Mask = blank, Color = colour };
            var result = CreateIconIndirect(ref made);
            DeleteObject(blank);
            DeleteObject(colour);
            return result;
        }
        finally
        {
            DeleteDC(dc);
            DeleteObject(info.Mask);
            if (info.Color != 0) DeleteObject(info.Color);
        }
    }

    /// <summary>Light parts become the app's blue and dark parts white, so the pointer reads on any background.</summary>
    public static uint Recolour(uint p)
    {
        const int r = 0x4D, g = 0x8D, b = 0xFF;
        var alpha = (int)(p >> 24);
        if (alpha == 0) return 0;
        int Straight(int shift) => Math.Min(255, (int)((p >> shift) & 0xFF) * 255 / alpha);
        var light = (Straight(16) * 299 + Straight(8) * 587 + Straight(0) * 114) / 1000;
        // Alpha stays, so soft edges stay soft; a dark drop shadow is mostly transparent and stays dark.
        if (alpha < 110 && light < 40) return p;
        uint Mix(int to) => (uint)((255 + (to - 255) * light / 255) * alpha / 255);
        return (uint)alpha << 24 | Mix(r) << 16 | Mix(g) << 8 | Mix(b);
    }

    static uint[] Pixels(nint dc, nint bitmap, int width, int height)
    {
        var pixels = new uint[width * height];
        var header = Header(width, height);
        GetDIBits(dc, bitmap, 0, (uint)height, pixels, ref header, 0);
        return pixels;
    }

    static BITMAPINFOHEADER Header(int width, int height) => new() { Size = 40, Width = width, Height = -height, Planes = 1, BitCount = 32 };

    [StructLayout(LayoutKind.Sequential)] struct ICONINFO { public int IsIcon; public uint HotX, HotY; public nint Mask, Color; }
    [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int Type, Width, Height, WidthBytes; public ushort Planes, BitsPixel; public nint Bits; }
    [StructLayout(LayoutKind.Sequential)]
    struct BITMAPINFOHEADER { public uint Size; public int Width, Height; public ushort Planes, BitCount; public uint Compression, SizeImage; public int XPels, YPels; public uint Used, Important; public uint Colours; }

    [DllImport("user32.dll")] static extern nint LoadCursorW(nint instance, nint name);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool SetSystemCursor(nint cursor, uint id);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool DestroyCursor(nint cursor);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool GetIconInfo(nint icon, out ICONINFO info);
    [DllImport("user32.dll")] static extern nint CreateIconIndirect(ref ICONINFO info);
    [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool SystemParametersInfoW(uint action, uint param, nint data, uint flags);
    [DllImport("gdi32.dll")] static extern int GetObjectW(nint handle, int size, out BITMAP bitmap);
    [DllImport("gdi32.dll")] static extern int GetDIBits(nint dc, nint bitmap, uint start, uint lines, [Out] uint[] bits, ref BITMAPINFOHEADER info, uint usage);
    [DllImport("gdi32.dll")] static extern nint CreateDIBSection(nint dc, ref BITMAPINFOHEADER info, uint usage, out nint bits, nint section, uint offset);
    [DllImport("gdi32.dll")] static extern nint CreateBitmap(int width, int height, uint planes, uint bits, nint data);
    [DllImport("gdi32.dll")] static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool DeleteDC(nint dc);
    [DllImport("gdi32.dll")] [return: MarshalAs(UnmanagedType.Bool)] static extern bool DeleteObject(nint handle);
}
