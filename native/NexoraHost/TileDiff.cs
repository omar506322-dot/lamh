namespace Nexora.Host;

/// <summary>Compares two pictures as a coarse grid, which ignores a blinking caret and still notices a changed line of text.</summary>
static class TileDiff
{
    public const int Columns = 32, Rows = 18, Cell = 10, Width = Columns * Cell, Height = Rows * Cell;
    const int PixelThreshold = 16, PixelsPerTile = 4;
    /// <summary>Fewer changed tiles than this is a clock, a caret or a spinner.</summary>
    const int MinTiles = 3;

    /// <summary>Box-averaged luminance, sampling every second pixel: enough precision at a quarter of the work.</summary>
    public static byte[] Downscale(byte[] bgra, int width, int height, int outWidth = Width, int outHeight = Height)
    {
        var result = new byte[outWidth * outHeight];
        for (var ty = 0; ty < outHeight; ty++)
        {
            int y0 = ty * height / outHeight, y1 = Math.Max(y0 + 1, (ty + 1) * height / outHeight);
            for (var tx = 0; tx < outWidth; tx++)
            {
                int x0 = tx * width / outWidth, x1 = Math.Max(x0 + 1, (tx + 1) * width / outWidth);
                long sum = 0;
                var n = 0;
                for (var y = y0; y < y1; y += 2)
                    for (var x = x0; x < x1; x += 2, n++)
                    {
                        var i = (y * width + x) * 4;
                        sum += bgra[i] * 29 + bgra[i + 1] * 150 + bgra[i + 2] * 77;
                    }
                result[ty * outWidth + tx] = (byte)(sum / n >> 8);
            }
        }
        return result;
    }

    public static bool[] ChangedTiles(byte[] before, byte[] after, bool[] ignored)
    {
        var changed = new bool[Columns * Rows];
        for (var t = 0; t < changed.Length; t++)
        {
            if (ignored[t]) continue;
            int left = t % Columns * Cell, top = t / Columns * Cell, count = 0;
            for (var y = 0; y < Cell; y++)
                for (var x = 0; x < Cell; x++)
                {
                    var i = (top + y) * Width + left + x;
                    if (Math.Abs(before[i] - after[i]) > PixelThreshold) count++;
                }
            changed[t] = count >= PixelsPerTile;
        }
        return changed;
    }

    public static bool IsMeaningful(bool[] changed) => changed.Count(c => c) >= MinTiles;

    /// <summary>Tiles touched by any of the rectangles, given in the coordinates of `area`.</summary>
    public static bool[] TilesUnder(IEnumerable<Rect> rects, Rect area)
    {
        var tiles = new bool[Columns * Rows];
        var list = rects.ToList();
        for (var t = 0; t < tiles.Length; t++) tiles[t] = list.Any(r => r.Intersect(TileRect(t % Columns, t / Columns, 1, 1, area)).Area > 0);
        return tiles;
    }

    static Rect TileRect(int column, int row, int columns, int rows, Rect area)
    {
        int x0 = area.X + column * area.Width / Columns, y0 = area.Y + row * area.Height / Rows;
        int x1 = area.X + (column + columns) * area.Width / Columns, y1 = area.Y + (row + rows) * area.Height / Rows;
        return new Rect(x0, y0, x1 - x0, y1 - y0);
    }

    /// <summary>Bounding boxes of connected groups of changed tiles, largest first.</summary>
    public static List<Rect> Regions(bool[] changed, Rect area, int limit = 8)
    {
        var seen = new bool[changed.Length];
        var boxes = new List<(int Tiles, Rect Box)>();
        for (var start = 0; start < changed.Length; start++)
        {
            if (!changed[start] || seen[start]) continue;
            int minX = Columns, minY = Rows, maxX = 0, maxY = 0, tiles = 0;
            var stack = new Stack<int>([start]);
            seen[start] = true;
            while (stack.TryPop(out var t))
            {
                int x = t % Columns, y = t / Columns;
                (minX, minY, maxX, maxY, tiles) = (Math.Min(minX, x), Math.Min(minY, y), Math.Max(maxX, x), Math.Max(maxY, y), tiles + 1);
                for (var ny = Math.Max(0, y - 1); ny <= Math.Min(Rows - 1, y + 1); ny++)
                    for (var nx = Math.Max(0, x - 1); nx <= Math.Min(Columns - 1, x + 1); nx++)
                    {
                        var n = ny * Columns + nx;
                        if (changed[n] && !seen[n]) { seen[n] = true; stack.Push(n); }
                    }
            }
            boxes.Add((tiles, TileRect(minX, minY, maxX - minX + 1, maxY - minY + 1, area)));
        }
        return [.. boxes.OrderByDescending(b => b.Tiles).Take(limit).Select(b => b.Box)];
    }
}
