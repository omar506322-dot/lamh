using System.Text;
using Microsoft.ML.OnnxRuntime;

namespace Nexora.Host;

/// <summary>One line of text found in a picture. Bounds are pixels of that picture.</summary>
sealed record FoundLine(string Text, Rect Bounds, double Score);

/// <summary>
/// PP-OCR (Apache-2.0) on the processor: one model finds the lines, one reads Latin, one reads Arabic. It reads what
/// Windows' own recogniser does not: pixel fonts, light text on pictures, and lines that mix both scripts.
/// </summary>
sealed class LineReader : IDisposable
{
    public const string Finder = "find.onnx", Latin = "latin.onnx", LatinLetters = "latin.yml", Arabic = "arabic.onnx", ArabicLetters = "arabic.yml";
    static readonly string[] Files = [Finder, Latin, LatinLetters, Arabic, ArabicLetters];

    /// <summary>The longer side the finder sees. 1920 finds one line more in 250 and takes a third longer.</summary>
    const int MaxSide = 1600;
    /// <summary>A small dialog is enlarged until its longer side has this length: 8 point text is too small for the finder otherwise.</summary>
    const int MinSide = 1000;
    const double PixelThreshold = 0.2, BoxThreshold = 0.45, Unclip = 1.4;
    const int LineHeight = 48, MaxLineWidth = 1600, BatchSize = 8;
    /// <summary>Above this the Latin reading is not questioned; below it the Arabic model reads the line as well.</summary>
    const double Certain = 0.9;
    /// <summary>What is read with less confidence than this is a texture and not text.</summary>
    const double Readable = 0.55;

    readonly InferenceSession _finder, _latin, _arabic;
    readonly string[] _latinLetters, _arabicLetters;

    public static bool Available(string? folder) => folder is not null && Files.All(f => File.Exists(Path.Combine(folder, f)));

    public LineReader(string folder)
    {
        using var options = new SessionOptions
        {
            // The user keeps working, or playing, while the window is read.
            IntraOpNumThreads = Math.Clamp(Environment.ProcessorCount / 3, 2, 4),
            LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR,
            EnableMemoryPattern = false
        };
        options.AddSessionConfigEntry("session.intra_op.allow_spinning", "0");
        InferenceSession Load(string name) => new(Path.Combine(folder, name), options);
        _finder = Load(Finder);
        _latin = Load(Latin);
        _arabic = Load(Arabic);
        _latinLetters = Letters(File.ReadLines(Path.Combine(folder, LatinLetters)));
        _arabicLetters = Letters(File.ReadLines(Path.Combine(folder, ArabicLetters)));
    }

    public void Dispose() { _finder.Dispose(); _latin.Dispose(); _arabic.Dispose(); }

    public List<FoundLine> Read(byte[] bgra, int width, int height)
    {
        var boxes = Find(bgra, width, height);
        if (boxes.Count == 0) return [];
        var latin = Recognise(_latin, _latinLetters, bgra, width, height, boxes);
        var doubtful = Enumerable.Range(0, boxes.Count).Where(i => latin[i].Score < Certain || HasOtherScript(latin[i].Text)).ToList();
        var arabic = Recognise(_arabic, _arabicLetters, bgra, width, height, [.. doubtful.Select(i => boxes[i])]);
        for (var n = 0; n < doubtful.Count; n++)
        {
            var i = doubtful[n];
            var text = ReadingOrder(arabic[n].Text);
            var better = OcrMerge.HasArabic(text) ? arabic[n].Score > (HasOtherScript(latin[i].Text) ? 0.5 : latin[i].Score - 0.05) : HasOtherScript(latin[i].Text) || arabic[n].Score > latin[i].Score + 0.05;
            if (better) latin[i] = (text, arabic[n].Score);
        }
        var lines = new List<FoundLine>();
        for (var i = 0; i < boxes.Count; i++)
        {
            var text = latin[i].Text.Trim();
            if (text.Length > 0 && latin[i].Score >= Readable) lines.Add(new FoundLine(text, boxes[i], Math.Round(latin[i].Score, 3)));
        }
        return lines;
    }

    /// <summary>Gives the working memory back after every picture; it would stay at the peak of the largest one, over 1 GB.</summary>
    static RunOptions Options()
    {
        var run = new RunOptions();
        run.AddRunConfigEntry("memory.enable_memory_arena_shrinkage", "cpu:0");
        return run;
    }

    // ── Finding lines ──

    List<Rect> Find(byte[] bgra, int width, int height)
    {
        var longer = Math.Max(width, height);
        var scale = longer > MaxSide ? (double)MaxSide / longer : longer < MinSide ? Math.Min(2.0, (double)MinSide / longer) : 1;
        // The network halves the picture five times.
        int w = Math.Max(32, (int)Math.Round(width * scale / 32) * 32), h = Math.Max(32, (int)Math.Round(height * scale / 32) * 32);
        var input = new float[3 * w * h];
        Resample(bgra, width, height, new Rect(0, 0, width, height), w, h, input, 0, w, [0.485f, 0.456f, 0.406f], [0.229f, 0.224f, 0.225f]);
        using var tensor = OrtValue.CreateTensorValueFromMemory(input, [1, 3, h, w]);
        using var run = Options();
        using var output = _finder.Run(run, _finder.InputNames, [tensor], _finder.OutputNames);
        var map = output[0].GetTensorDataAsSpan<float>();
        return [.. Joined(TextBoxes(map, w, h)).Select(b =>
        {
            int x = Math.Clamp((int)Math.Floor((double)b.X * width / w), 0, width - 1), y = Math.Clamp((int)Math.Floor((double)b.Y * height / h), 0, height - 1);
            return new Rect(x, y, Math.Clamp((int)Math.Ceiling((double)b.Width * width / w), 1, width - x), Math.Clamp((int)Math.Ceiling((double)b.Height * height / h), 1, height - y));
        }).OrderBy(b => b.Y + b.Height / 2).ThenBy(b => b.X)];
    }

    /// <summary>Words of one line that the finder took apart. Two buttons side by side are further apart than a space.</summary>
    public static List<Rect> Joined(List<Rect> boxes)
    {
        var lines = new List<Rect>();
        foreach (var box in boxes.OrderBy(b => b.X))
        {
            var at = lines.FindIndex(l =>
            {
                double height = Math.Min(l.Height, box.Height), overlap = Math.Min(l.Bottom, box.Bottom) - Math.Max(l.Y, box.Y);
                return overlap >= height * 0.7 && Math.Max(l.Height, box.Height) <= height * 1.6 && box.X - l.Right <= height * 0.45;
            });
            if (at < 0) { lines.Add(box); continue; }
            int x = Math.Min(lines[at].X, box.X), y = Math.Min(lines[at].Y, box.Y);
            lines[at] = new Rect(x, y, Math.Max(lines[at].Right, box.Right) - x, Math.Max(lines[at].Bottom, box.Bottom) - y);
        }
        return lines;
    }

    /// <summary>Connected areas of the probability map, grown by the margin the finder was trained to cut away.</summary>
    static List<Rect> TextBoxes(ReadOnlySpan<float> map, int w, int h)
    {
        var seen = new bool[w * h];
        var stack = new Stack<int>();
        var boxes = new List<Rect>();
        for (var start = 0; start < seen.Length; start++)
        {
            if (seen[start] || map[start] <= PixelThreshold) continue;
            int left = w, right = 0, top = h, bottom = 0, count = 0;
            double sum = 0;
            seen[start] = true;
            stack.Push(start);
            while (stack.TryPop(out var p))
            {
                int x = p % w, y = p / w;
                left = Math.Min(left, x); right = Math.Max(right, x); top = Math.Min(top, y); bottom = Math.Max(bottom, y);
                sum += map[p];
                count++;
                for (var dy = -1; dy <= 1; dy++)
                    for (var dx = -1; dx <= 1; dx++)
                    {
                        int nx = x + dx, ny = y + dy, q = ny * w + nx;
                        if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[q] || map[q] <= PixelThreshold) continue;
                        seen[q] = true;
                        stack.Push(q);
                    }
            }
            int bw = right - left + 1, bh = bottom - top + 1;
            // A slanted line fills little of its upright box; reading that box would mix it with its surroundings.
            if (bw < 3 || bh < 3 || sum / count < BoxThreshold || count < bw * bh * 0.35) continue;
            var grow = (int)Math.Round(bw * bh * Unclip / (2.0 * (bw + bh)));
            int x0 = Math.Max(0, left - grow), y0 = Math.Max(0, top - grow);
            boxes.Add(new Rect(x0, y0, Math.Min(w, right + 1 + grow) - x0, Math.Min(h, bottom + 1 + grow) - y0));
        }
        return boxes;
    }

    // ── Reading lines ──

    static (string Text, double Score)[] Recognise(InferenceSession model, string[] letters, byte[] bgra, int width, int height, List<Rect> boxes)
    {
        var results = new (string, double)[boxes.Count];
        int WidthOf(Rect b) => Math.Clamp((int)Math.Ceiling((double)LineHeight * b.Width / b.Height), 16, MaxLineWidth);
        // Lines of like width together: the shorter ones of a batch are padded to the longest.
        foreach (var batch in Enumerable.Range(0, boxes.Count).OrderBy(i => WidthOf(boxes[i])).Chunk(BatchSize))
        {
            var w = (Math.Max(LineHeight * 2, batch.Max(i => WidthOf(boxes[i]))) + 7) / 8 * 8;
            var size = 3 * LineHeight * w;
            var input = new float[batch.Length * size];
            for (var n = 0; n < batch.Length; n++) Resample(bgra, width, height, boxes[batch[n]], WidthOf(boxes[batch[n]]), LineHeight, input, n * size, w, [0.5f, 0.5f, 0.5f], [0.5f, 0.5f, 0.5f]);
            using var tensor = OrtValue.CreateTensorValueFromMemory(input, [batch.Length, 3, LineHeight, w]);
            using var run = Options();
            using var output = model.Run(run, model.InputNames, [tensor], model.OutputNames);
            var shape = output[0].GetTensorTypeAndShape().Shape;
            int steps = (int)shape[1], classes = (int)shape[2];
            var all = output[0].GetTensorDataAsSpan<float>();
            for (var n = 0; n < batch.Length; n++) results[batch[n]] = Decode(all.Slice(n * steps * classes, steps * classes), classes, letters);
        }
        return results;
    }

    /// <summary>Class 0 means "no new letter"; a letter that spans several steps counts once.</summary>
    public static (string Text, double Score) Decode(ReadOnlySpan<float> steps, int classes, string[] letters)
    {
        var text = new StringBuilder();
        double sum = 0;
        int count = 0, previous = 0;
        for (var at = 0; at < steps.Length; at += classes)
        {
            var step = steps.Slice(at, classes);
            var best = 0;
            for (var c = 1; c < classes; c++) if (step[c] > step[best]) best = c;
            if (best != 0 && best != previous)
            {
                text.Append(best <= letters.Length ? letters[best - 1] : " ");
                sum += step[best];
                count++;
            }
            previous = best;
        }
        return (text.ToString(), count == 0 ? 0 : sum / count);
    }

    /// <summary>The Arabic model writes what it sees from left to right; Latin runs and numbers inside keep their direction.</summary>
    public static string ReadingOrder(string seen)
    {
        if (!OcrMerge.HasArabic(seen)) return seen;
        var parts = new List<string>();
        var run = new StringBuilder();
        void Flush()
        {
            if (run.Length == 0) return;
            // Spaces around a Latin run belong to the sentence, not to the run.
            var text = run.ToString();
            var inner = text.Trim();
            parts.Add(text[..(text.Length - text.TrimStart().Length)]);
            if (inner.Length > 0) parts.Add(inner);
            parts.Add(text[text.TrimEnd().Length..]);
            run.Clear();
        }
        foreach (var c in seen)
        {
            if (c is ' ' or ':' or '*' or '.' or '/' or '%' or '+' or '-' || char.IsAsciiLetterOrDigit(c)) run.Append(c);
            else { Flush(); parts.Add(c switch { '(' => ")", ')' => "(", '[' => "]", ']' => "[", _ => c.ToString() }); }
        }
        Flush();
        parts.Reverse();
        return string.Join(' ', string.Concat(parts).Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }

    /// <summary>The Latin model also knows Chinese and Japanese, and answers with those letters when it is shown Arabic.</summary>
    static bool HasOtherScript(string text) => text.Any(c => c >= '\u2E80' && c is not ((>= '\uFB00' and <= '\uFEFF') or (>= '\uE000' and <= '\uF8FF')));

    /// <summary>The letters a model can write, from the list that is published with it.</summary>
    public static string[] Letters(IEnumerable<string> yml)
    {
        var letters = new List<string>();
        var inside = false;
        foreach (var line in yml)
        {
            if (!inside) { inside = line.TrimEnd() == "  character_dict:"; continue; }
            if (!line.StartsWith("  - ")) break;
            var item = line[4..];
            if (item.Length >= 2 && item[0] == '\'' && item[^1] == '\'') item = item[1..^1].Replace("''", "'");
            else if (item.Length >= 2 && item[0] == '"' && item[^1] == '"') item = System.Text.Json.JsonSerializer.Deserialize<string>(item)!;
            letters.Add(item);
        }
        return [.. letters];
    }

    /// <summary>
    /// Scales one part of the picture into a planar tensor. Shrinking averages the source pixels, so thin strokes stay;
    /// enlarging interpolates.
    /// </summary>
    static void Resample(byte[] bgra, int width, int height, Rect part, int toWidth, int toHeight, float[] into, int offset, int stride, float[] mean, float[] deviation)
    {
        var (xs, xWeights, xSpan) = Weights(part.X, part.Width, toWidth, width);
        var (ys, yWeights, ySpan) = Weights(part.Y, part.Height, toHeight, height);
        var plane = stride * toHeight;
        Parallel.For(0, toHeight, new ParallelOptions { MaxDegreeOfParallelism = toHeight * toWidth > 200_000 ? 4 : 1 }, y =>
        {
            for (var x = 0; x < toWidth; x++)
            {
                float b = 0, g = 0, r = 0;
                for (var j = 0; j < ySpan; j++)
                {
                    var wy = yWeights[y * ySpan + j];
                    if (wy == 0) continue;
                    var row = ys[y * ySpan + j] * width;
                    for (var i = 0; i < xSpan; i++)
                    {
                        var weight = wy * xWeights[x * xSpan + i];
                        if (weight == 0) continue;
                        var p = (row + xs[x * xSpan + i]) * 4;
                        b += bgra[p] * weight; g += bgra[p + 1] * weight; r += bgra[p + 2] * weight;
                    }
                }
                var at = offset + y * stride + x;
                into[at] = (b / 255 - mean[0]) / deviation[0];
                into[at + plane] = (g / 255 - mean[1]) / deviation[1];
                into[at + plane * 2] = (r / 255 - mean[2]) / deviation[2];
            }
        });
    }

    static (int[] Index, float[] Weight, int Span) Weights(int from, int length, int to, int limit)
    {
        var ratio = (double)length / to;
        var reach = Math.Max(1, ratio);
        var span = (int)Math.Ceiling(reach) * 2 + 1;
        var index = new int[to * span];
        var weight = new float[to * span];
        for (var i = 0; i < to; i++)
        {
            var center = from + (i + 0.5) * ratio - 0.5;
            var first = (int)Math.Floor(center - reach) + 1;
            double sum = 0;
            for (var k = 0; k < span; k++)
            {
                var w = Math.Max(0, 1 - Math.Abs(first + k - center) / reach);
                index[i * span + k] = Math.Clamp(first + k, 0, limit - 1);
                weight[i * span + k] = (float)w;
                sum += w;
            }
            for (var k = 0; k < span; k++) weight[i * span + k] /= (float)sum;
        }
        return (index, weight, span);
    }
}
