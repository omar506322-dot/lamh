using System.Globalization;
using System.Text;

namespace Nexora.Host;

static class TextMatch
{
    /// <summary>Folds case, diacritics and the Arabic spelling variants people mix freely (أ/ا، ة/ه، ى/ي).</summary>
    public static string Normalise(string text)
    {
        var sb = new StringBuilder(text.Length);
        foreach (var c in text.Normalize(NormalizationForm.FormKD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) is UnicodeCategory.NonSpacingMark or UnicodeCategory.Format || c == 'ـ') continue;
            var folded = c switch { 'أ' or 'إ' or 'آ' or 'ٱ' => 'ا', 'ة' => 'ه', 'ى' => 'ي', 'ؤ' => 'و', 'ئ' => 'ي', _ => char.ToLowerInvariant(c) };
            if (char.IsWhiteSpace(folded)) { if (sb.Length > 0 && sb[^1] != ' ') sb.Append(' '); }
            else sb.Append(folded);
        }
        return sb.ToString().TrimEnd();
    }

    /// <summary>0 = no match, 100 = the same name.</summary>
    public static int Score(string query, string name)
    {
        string q = Normalise(query), n = Normalise(name);
        if (q.Length == 0 || n.Length == 0) return 0;
        if (q == n) return 100;
        if (Compact(q) == Compact(n)) return 95;
        string[] words = Words(n), wanted = Words(q);
        // Version numbers do not make a name less exact.
        var extra = words.Count(w => !wanted.Contains(w) && !w.All(char.IsDigit));
        if (wanted.Length > 0 && wanted.All(words.Contains)) return 85 - Math.Min(20, extra * 3) + (n.StartsWith(q) ? 5 : 0);
        if (wanted.Length > 0 && wanted.All(t => t.Length >= 2 && words.Any(w => w.StartsWith(t)))) return 60 - Math.Min(15, words.Length * 2) + (n.StartsWith(q) ? 5 : 0);
        return q.Length >= 4 && n.Contains(q) ? 35 : 0;
    }

    static string[] Words(string s) => s.Split([' ', '-', '_', '.', '(', ')', ',', '/', ':'], StringSplitOptions.RemoveEmptyEntries);
    static string Compact(string s) => string.Concat(Words(s));
}
