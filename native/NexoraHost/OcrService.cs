using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

namespace Nexora.Host;

readonly record struct OcrWord(string Text, Rect Bounds);
sealed record OcrLine(string Text, Rect Bounds, string Language);

sealed class OcrService
{
    /// <summary>Below this height the recogniser misses Arabic dots; screens are therefore read at twice their size when they fit.</summary>
    const double Upscale = 2;

    public static string[] Languages() => [.. OcrEngine.AvailableRecognizerLanguages.Select(l => l.LanguageTag)];

    /// <summary>Where the application keeps the text recognition models; without them Windows' own recogniser is used.</summary>
    public static string? ModelFolder { get; set; }

    /// <summary>The models hold about 150 MB, which a PC that is used for something else gets back.</summary>
    const int IdleMs = 180_000;

    readonly ReaderWriterLockSlim _use = new();
    readonly Timer _idle;
    LineReader? _reader;
    bool _broken;

    public OcrService() => _idle = new Timer(_ => Release());

    void Release()
    {
        _use.EnterWriteLock();
        try { _reader?.Dispose(); _reader = null; } finally { _use.ExitWriteLock(); }
    }

    /// <summary>null when the models are missing or cannot be loaded.</summary>
    List<OcrLine>? ReadWithModels(Picture picture)
    {
        if (_broken || !LineReader.Available(ModelFolder)) return null;
        _use.EnterWriteLock();
        try { _reader ??= new LineReader(ModelFolder!); }
        catch (Exception e) when (e is not OutOfMemoryException) { _broken = true; Console.Error.WriteLine($"text recognition models: {e.Message}"); return null; }
        finally { _use.ExitWriteLock(); }
        _use.EnterReadLock();
        try
        {
            return _reader?.Read(picture.Pixels, picture.Width, picture.Height)
                .Select(l => new OcrLine(l.Text, l.Bounds with { X = l.Bounds.X + picture.Source.X, Y = l.Bounds.Y + picture.Source.Y }, OcrMerge.IsArabic(l.Text) ? "ar" : "en")).ToList();
        }
        finally { _use.ExitReadLock(); _idle.Change(IdleMs, Timeout.Infinite); }
    }

    public List<OcrLine> Read(Picture picture, string[]? languages = null) => ReadWithModels(picture) ?? ReadWithWindows(picture, languages);

    public static List<OcrLine> ReadWithWindows(Picture picture, string[]? languages)
    {
        var engines = OcrEngine.AvailableRecognizerLanguages
            .Where(l => languages is null ? l.LanguageTag.StartsWith("ar") || l.LanguageTag.StartsWith("en") : languages.Any(w => l.LanguageTag.StartsWith(w.Split('-')[0], StringComparison.OrdinalIgnoreCase)))
            .GroupBy(l => l.LanguageTag.Split('-')[0]).Select(g => g.First()).ToList();
        if (engines.Count == 0) throw new RpcException(ErrorCode.NotFound, "no Windows text recognition language is installed for this request");

        var max = (double)OcrEngine.MaxImageDimension;
        var scale = Math.Min(Upscale, Math.Min(max / picture.Width, max / picture.Height));
        using var bitmap = Scaled(picture, scale);
        var results = engines.AsParallel().AsOrdered().Select(l => (Tag: l.LanguageTag, Lines: Recognise(l, bitmap, scale, picture.Source))).ToList();
        return OcrMerge.Merge(results.Find(r => r.Tag.StartsWith("ar")), results.Find(r => !r.Tag.StartsWith("ar")));
    }

    static List<List<OcrWord>> Recognise(Language language, SoftwareBitmap bitmap, double scale, Rect origin)
    {
        var engine = OcrEngine.TryCreateFromLanguage(language) ?? throw new RpcException(ErrorCode.Failed, $"text recognition for {language.LanguageTag} is unavailable");
        var result = engine.RecognizeAsync(bitmap).AsTask().GetAwaiter().GetResult();
        return [.. result.Lines.Select(line => line.Words.Select(w => new OcrWord(w.Text, new Rect(
            origin.X + (int)Math.Floor(w.BoundingRect.X / scale), origin.Y + (int)Math.Floor(w.BoundingRect.Y / scale),
            (int)Math.Ceiling(w.BoundingRect.Width / scale), (int)Math.Ceiling(w.BoundingRect.Height / scale)))).ToList())];
    }

    static SoftwareBitmap Scaled(Picture picture, double scale)
    {
        if (scale == 1) return picture.ToBitmap();
        // SoftwareBitmap cannot scale itself; an uncompressed BMP round trip through WIC is the cheapest route.
        using var stream = new Windows.Storage.Streams.InMemoryRandomAccessStream();
        using var original = picture.ToBitmap();
        var encoder = BitmapEncoder.CreateAsync(BitmapEncoder.BmpEncoderId, stream).AsTask().GetAwaiter().GetResult();
        encoder.SetSoftwareBitmap(original);
        encoder.BitmapTransform.ScaledWidth = (uint)Math.Round(picture.Width * scale);
        encoder.BitmapTransform.ScaledHeight = (uint)Math.Round(picture.Height * scale);
        encoder.BitmapTransform.InterpolationMode = BitmapInterpolationMode.Cubic;
        encoder.FlushAsync().AsTask().GetAwaiter().GetResult();
        var decoder = BitmapDecoder.CreateAsync(stream).AsTask().GetAwaiter().GetResult();
        return decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore).AsTask().GetAwaiter().GetResult();
    }
}

/// <summary>
/// The Arabic recogniser reads Arabic and mangles Latin; the English one reads Latin and invents letters for Arabic.
/// Word by word, a word with Arabic letters is taken from the first and everything else from the second.
/// </summary>
static class OcrMerge
{
    public static List<OcrLine> Merge((string Tag, List<List<OcrWord>> Lines) arabic, (string Tag, List<List<OcrWord>> Lines) latin)
    {
        if (arabic.Lines is null) return [.. (latin.Lines ?? []).Where(l => l.Count > 0).Select(l => Line(l, latin.Tag))];
        if (latin.Lines is null) return [.. arabic.Lines.Where(l => l.Count > 0).Select(l => Line(l, arabic.Tag))];

        var arabicWords = arabic.Lines.SelectMany(l => l).Where(w => IsArabic(w.Text)).ToList();
        var latinLines = latin.Lines.Select(l => l.Where(w => !arabicWords.Any(a => Covers(a.Bounds, w.Bounds))).ToList()).ToList();
        var latinWords = latinLines.SelectMany(l => l).ToList();

        var rows = new List<List<OcrWord>>();
        foreach (var line in arabic.Lines)
        {
            // Digits and names the Latin recogniser missed are still better than nothing.
            var kept = line.Where(w => IsArabic(w.Text) || !latinWords.Any(l => Covers(l.Bounds, w.Bounds) || Covers(w.Bounds, l.Bounds))).ToList();
            if (kept.Any(w => IsArabic(w.Text))) rows.Add(kept);
        }
        foreach (var line in latinLines.Where(l => l.Count > 0))
        {
            var row = rows.Find(r => SameRow(Union(r), Union(line)));
            if (row is null) rows.Add(line); else row.AddRange(line);
        }
        return [.. rows.Select(r => Line(r, ReadsRightToLeft(r) ? arabic.Tag : latin.Tag)).OrderBy(l => l.Bounds.Y / 12).ThenBy(l => l.Bounds.X)];
    }

    /// <summary>Mostly Arabic, or Arabic at the right end where a right-to-left sentence starts: "افتح Unreal Engine".</summary>
    static bool ReadsRightToLeft(List<OcrWord> row) =>
        row.Count(w => IsArabic(w.Text)) * 2 >= row.Count || (IsArabic(row.MaxBy(w => w.Bounds.Right).Text) && !IsArabic(row.MinBy(w => w.Bounds.X).Text));

    static OcrLine Line(List<OcrWord> words, string tag) => new(string.Join(' ', InReadingOrder(words, tag.StartsWith("ar")).Select(w => w.Text)), Union(words), tag);

    /// <summary>In a right-to-left line the words run leftwards, but a run of Latin words inside it still runs rightwards.</summary>
    static IEnumerable<OcrWord> InReadingOrder(List<OcrWord> words, bool rightToLeft)
    {
        if (!rightToLeft) return words.OrderBy(w => w.Bounds.X);
        var ordered = new List<OcrWord>();
        var run = new List<OcrWord>();
        void Flush() { run.Reverse(); ordered.AddRange(run); run.Clear(); }
        foreach (var w in words.OrderByDescending(w => w.Bounds.Right))
        {
            if (IsArabic(w.Text)) { Flush(); ordered.Add(w); } else run.Add(w);
        }
        Flush();
        return ordered;
    }

    static bool IsArabicLetter(char c) => c is >= '\u0600' and <= '\u06FF' or >= '\u0750' and <= '\u077F' or >= '\uFB50' and <= '\uFEFC';

    public static bool HasArabic(string text) => text.Any(IsArabicLetter);

    public static bool IsArabic(string text)
    {
        int arabic = text.Count(IsArabicLetter);
        return arabic > 0 && arabic * 2 >= text.Count(char.IsLetterOrDigit);
    }

    /// <summary>At least half of `inner` lies under `outer`.</summary>
    static bool Covers(Rect outer, Rect inner) => outer.Intersect(inner).Area * 2 >= Math.Max(1, inner.Area);

    /// <summary>Same baseline and close enough horizontally to be one sentence rather than two columns.</summary>
    static bool SameRow(Rect a, Rect b)
    {
        var overlap = Math.Min(a.Bottom, b.Bottom) - Math.Max(a.Y, b.Y);
        var gap = Math.Max(a.X, b.X) - Math.Min(a.Right, b.Right);
        var height = Math.Min(a.Height, b.Height);
        return overlap * 2 >= height && gap <= Math.Max(a.Height, b.Height) * 1.5;
    }

    static Rect Union(List<OcrWord> words)
    {
        int x = words.Min(w => w.Bounds.X), y = words.Min(w => w.Bounds.Y);
        return new Rect(x, y, words.Max(w => w.Bounds.Right) - x, words.Max(w => w.Bounds.Bottom) - y);
    }
}
