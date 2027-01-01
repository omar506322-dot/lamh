namespace Nexora.Host;

/// <summary>An upright rectangle that a person sees as a field, a button or a tick box. Shade: 0 black … 255 white. Color: #rrggbb.</summary>
sealed record FoundBox(Rect Bounds, int Shade, string Color);

/// <summary>
/// Finds the fields and buttons of programs that draw everything themselves: connected areas of nearly one colour whose
/// outline is a rectangle. The letters inside only make holes in the area.
/// </summary>
static class Boxes
{
    /// <summary>Neighbouring pixels of one surface may differ this much: gradients and the stone texture of game buttons.</summary>
    const int Tolerance = 9;
    const int MinWidth = 11, MinHeight = 11, MaxHeight = 90;
    /// <summary>Share of each edge that the area has to reach; rounded corners and letters may take the rest.</summary>
    const double EdgeFill = 0.72, AreaFill = 0.5;

    /// <summary>A drawing has larger areas than a form: the openings of a cabinet fill a whole pane.</summary>
    public static List<FoundBox> Find(Picture picture, int maxHeight = MaxHeight)
    {
        int w = picture.Width, h = picture.Height;
        var p = picture.Pixels;
        var parent = new int[w * h];
        int Root(int i) { while (parent[i] != i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; }
        bool Same(int a, int b)
        {
            a *= 4; b *= 4;
            return Math.Abs(p[a] - p[b]) <= Tolerance && Math.Abs(p[a + 1] - p[b + 1]) <= Tolerance && Math.Abs(p[a + 2] - p[b + 2]) <= Tolerance;
        }
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
            {
                var i = y * w + x;
                parent[i] = i;
                if (x > 0 && Same(i, i - 1)) parent[i] = Root(i - 1);
                if (y > 0 && Same(i, i - w))
                {
                    int a = Root(i), b = Root(i - w);
                    if (a != b) parent[Math.Max(a, b)] = Math.Min(a, b);
                }
            }

        var areas = new Dictionary<int, Area>();
        for (var i = 0; i < parent.Length; i++)
        {
            var root = Root(i);
            if (!areas.TryGetValue(root, out var area)) areas[root] = area = new Area();
            area.Add(i % w, i / w, p[i * 4 + 2], p[i * 4 + 1], p[i * 4]);
        }

        var boxes = new List<FoundBox>();
        foreach (var (root, area) in areas)
        {
            int bw = area.Right - area.Left + 1, bh = area.Bottom - area.Top + 1;
            if (bw < MinWidth || bh < MinHeight || bh > maxHeight || bw > w * 0.95 || area.Count < bw * bh * AreaFill) continue;
            double Along(int x, int y, int dx, int dy, int length)
            {
                var hits = 0;
                for (var n = 0; n < length; n++) if (Root((y + dy * n) * w + x + dx * n) == root) hits++;
                return (double)hits / length;
            }
            if (Along(area.Left, area.Top, 1, 0, bw) < EdgeFill || Along(area.Left, area.Bottom, 1, 0, bw) < EdgeFill ||
                Along(area.Left, area.Top, 0, 1, bh) < EdgeFill || Along(area.Right, area.Top, 0, 1, bh) < EdgeFill) continue;
            boxes.Add(new FoundBox(new Rect(picture.Source.X + area.Left, picture.Source.Y + area.Top, bw, bh), (int)((area.Red + area.Green + area.Blue) / 3 / area.Count), area.Color));
        }
        return [.. boxes.OrderBy(b => b.Bounds.Y).ThenBy(b => b.Bounds.X).Take(400)];
    }

    sealed class Area
    {
        public int Left = int.MaxValue, Top = int.MaxValue, Right, Bottom, Count;
        public long Red, Green, Blue;
        public string Color => $"#{Red / Count:x2}{Green / Count:x2}{Blue / Count:x2}";
        public void Add(int x, int y, int red, int green, int blue)
        {
            if (x < Left) Left = x;
            if (x > Right) Right = x;
            if (y < Top) Top = y;
            if (y > Bottom) Bottom = y;
            Count++;
            Red += red;
            Green += green;
            Blue += blue;
        }
    }
}
