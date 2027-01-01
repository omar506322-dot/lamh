using System.Text;
using System.Diagnostics;
using System.Text.Json;
using Windows.Graphics.Imaging;

namespace Nexora.Host.Tests;

/// <summary>
/// Measures text recognition on real pictures. Runs only when NEXORA_EYES names a folder with pictures and truth.json
/// ({"file": ["line", …]}); NEXORA_OCR is the folder with the models.
/// </summary>
public class EyesBench
{
    internal static Picture Load(string path)
    {
        using var file = File.OpenRead(path);
        var decoder = BitmapDecoder.CreateAsync(file.AsRandomAccessStream()).AsTask().GetAwaiter().GetResult();
        var pixels = decoder.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore, new BitmapTransform(), ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage).AsTask().GetAwaiter().GetResult().DetachPixelData();
        int w = (int)decoder.PixelWidth, h = (int)decoder.PixelHeight;
        return new Picture(pixels, w, h, new Rect(0, 0, w, h));
    }

    static string Plain(string s) => string.Concat(TextMatch.Normalise(s).Where(char.IsLetterOrDigit));

    /// <summary>One wrong letter in seven still finds the right button.</summary>
    static bool Same(string a, string b)
    {
        if (Math.Abs(a.Length - b.Length) > 2) return false;
        var row = Enumerable.Range(0, b.Length + 1).ToArray();
        for (var i = 1; i <= a.Length; i++)
        {
            var diagonal = row[0];
            row[0] = i;
            for (var j = 1; j <= b.Length; j++) (diagonal, row[j]) = (row[j], Math.Min(Math.Min(row[j], row[j - 1]) + 1, diagonal + (a[i - 1] == b[j - 1] ? 0 : 1)));
        }
        return row[b.Length] <= Math.Max(a.Length, b.Length) / 7;
    }

    /// <summary>Writes lines and boxes of every picture as JSON: input for the unit tests of src/main/host/sight.ts.</summary>
    [Fact]
    public void Export()
    {
        var folder = Environment.GetEnvironmentVariable("NEXORA_EYES");
        Assert.SkipWhen(folder is null, "NEXORA_EYES is not set");
        OcrService.ModelFolder = Environment.GetEnvironmentVariable("NEXORA_OCR");
        var ocr = new OcrService();
        var all = new Dictionary<string, object>();
        var fields = new StringBuilder();
        foreach (var name in JsonSerializer.Deserialize<Dictionary<string, string[]>>(File.ReadAllText(Path.Combine(folder, "truth.json")))!.Keys)
        {
            var picture = Load(Path.Combine(folder, name));
            var clock = Stopwatch.StartNew();
            var boxes = Boxes.Find(picture);
            // One field on its own, as it is read back after typing.
            foreach (var box in name.StartsWith("dlg") ? boxes.Where(b => b.Bounds.Width is > 60 and < 120) : [])
            {
                var alone = Stopwatch.StartNew();
                var b = box.Bounds;
                var text = string.Join(" | ", ocr.Read(picture.Crop(new Rect(b.X - 4, b.Y - 6, b.Width + 8, b.Height + 12))).Select(l => l.Text));
                fields.AppendLine($"{name} {b.X},{b.Y}: {text} in {alone.ElapsedMilliseconds} ms");
            }
            all[name] = new { width = picture.Width, height = picture.Height, boxMs = clock.ElapsedMilliseconds, lines = ocr.Read(picture), boxes };
        }
        File.WriteAllText(Path.Combine(folder, "fields.txt"), fields.ToString());
        File.WriteAllText(Path.Combine(folder, "seen.json"), JsonSerializer.Serialize(all, Json.Options));
    }

    [Fact]
    public void Compare()
    {
        var folder = Environment.GetEnvironmentVariable("NEXORA_EYES");
        Assert.SkipWhen(folder is null, "NEXORA_EYES is not set");
        OcrService.ModelFolder = Environment.GetEnvironmentVariable("NEXORA_OCR");
        var truth = JsonSerializer.Deserialize<Dictionary<string, string[]>>(File.ReadAllText(Path.Combine(folder, "truth.json")))!;
        var ocr = new OcrService();
        var report = new System.Text.StringBuilder();
        long spent = 0;
        int total = 0, windows = 0, models = 0;
        foreach (var (name, lines) in truth)
        {
            var picture = Load(Path.Combine(folder, name));
            (int Hits, long Ms, List<OcrLine> Lines) Measure(Func<List<OcrLine>> read)
            {
                var clock = Stopwatch.StartNew();
                var found = read();
                var ms = clock.ElapsedMilliseconds;
                var all = found.Select(l => Plain(l.Text)).ToList();
                return (lines.Count(l => all.Any(f => Same(f, Plain(l)))), ms, found);
            }
            var a = Measure(() => OcrService.ReadWithWindows(picture, null));
            var b = Measure(() => ocr.Read(picture));
            var again = Measure(() => ocr.Read(picture));
            total += lines.Length; windows += a.Hits; models += b.Hits; spent += again.Ms;
            report.AppendLine($"{name} {picture.Width}x{picture.Height}: Windows {a.Hits}/{lines.Length} in {a.Ms} ms, models {b.Hits}/{lines.Length} in {again.Ms} ms");
            foreach (var l in lines.Where(l => !b.Lines.Any(f => Same(Plain(f.Text), Plain(l))))) report.AppendLine($"    models missed: {l}");
            report.AppendLine("    models read: " + string.Join(" | ", b.Lines.Select(l => l.Text)));
        }
        report.AppendLine($"TOTAL time {spent} ms, Windows {windows}/{total}, models {models}/{total}, memory {Process.GetCurrentProcess().PrivateMemorySize64 >> 20} MB");
        File.WriteAllText(Path.Combine(folder, "report.txt"), report.ToString());
    }
}
