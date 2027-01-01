using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Nexora.Host;

/// <summary>Error codes shared with HOST_ERRORS in src/shared/contracts.ts, plus the JSON-RPC standard ones.</summary>
static class ErrorCode
{
    public const int StaleEpoch = -32001, Halted = -32002, NotFound = -32003, Elevated = -32004, Timeout = -32005;
    /// <summary>Host-only: a password field is focused or targeted.</summary>
    public const int Protected = -32006;
    /// <summary>Host-only: the target window changed or refused while the action was running.</summary>
    public const int Failed = -32007;
    public const int Cancelled = -32008;
    public const int Parse = -32700, InvalidRequest = -32600, MethodNotFound = -32601, InvalidParams = -32602, Internal = -32603;
}

sealed class RpcException(int code, string message, object? data = null) : Exception(message)
{
    public int Code { get; } = code;
    public object? ErrorData { get; } = data;
}

readonly record struct Rect(int X, int Y, int Width, int Height)
{
    [JsonIgnore] public int Right => X + Width;
    [JsonIgnore] public int Bottom => Y + Height;
    [JsonIgnore] public long Area => (long)Math.Max(0, Width) * Math.Max(0, Height);

    public bool Contains(int x, int y) => x >= X && y >= Y && x < Right && y < Bottom;

    public Rect Intersect(Rect o)
    {
        int x = Math.Max(X, o.X), y = Math.Max(Y, o.Y);
        return new Rect(x, y, Math.Max(0, Math.Min(Right, o.Right) - x), Math.Max(0, Math.Min(Bottom, o.Bottom) - y));
    }
}

/// <param name="Kind">window; dialog: belongs to another window; popup: a menu, list or nameless panel of the program in front.</param>
/// <param name="Owner">The window a dialog or popup belongs to.</param>
/// <param name="Blocked">An open dialog keeps this window from being used.</param>
/// <summary>Items and Selected: what a drop-down list offers, without opening it.</summary>
sealed record WindowPart(int Id, string Class, string Text, Rect Bounds, bool Enabled, int Parent, string[]? Items = null, int? Selected = null)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string[]? Items { get; init; } = Items;
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? Selected { get; init; } = Selected;
}

sealed record WindowInfo(string WindowId, string Title, string ProcessName, int Pid, Rect Bounds, bool Active, bool Minimized, string Kind = "window", string? Owner = null, bool Blocked = false)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Owner { get; init; } = Owner;
}

static class Json
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        // The peer is our own process over a pipe; escaping every Arabic letter would triple the traffic.
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };
}

/// <summary>Typed, validated access to a request's params.</summary>
readonly struct Args(JsonElement root)
{
    static RpcException Bad(string name, string expected) => new(ErrorCode.InvalidParams, $"param '{name}' must be {expected}");

    bool Get(string name, out JsonElement v)
    {
        v = default;
        return root.ValueKind == JsonValueKind.Object && root.TryGetProperty(name, out v) && v.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined);
    }

    public bool Has(string name) => Get(name, out _);
    public string? OptString(string name) => !Get(name, out var v) ? null : v.ValueKind == JsonValueKind.String ? v.GetString() : throw Bad(name, "a string");
    public string String(string name) => OptString(name) ?? throw Bad(name, "a string");
    public double? OptNumber(string name) => !Get(name, out var v) ? null : v.ValueKind == JsonValueKind.Number && double.IsFinite(v.GetDouble()) ? v.GetDouble() : throw Bad(name, "a number");
    public double Number(string name) => OptNumber(name) ?? throw Bad(name, "a number");
    public int Int(string name, int fallback, int min, int max) => (int)Math.Clamp(Math.Round(OptNumber(name) ?? fallback), min, max);
    public int Coordinate(string name) => (int)Math.Clamp(Math.Round(Number(name)), -1_000_000, 1_000_000);
    public long Epoch() => Get("epoch", out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var e) ? e : throw Bad("epoch", "an integer");
    public bool Bool(string name) => Get(name, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : throw Bad(name, "a boolean");

    public Args Object(string name) => Get(name, out var v) && v.ValueKind == JsonValueKind.Object ? new Args(v) : throw Bad(name, "an object");

    public string[]? OptStrings(string name)
    {
        if (!Get(name, out var v)) return null;
        if (v.ValueKind != JsonValueKind.Array || v.EnumerateArray().Any(e => e.ValueKind != JsonValueKind.String)) throw Bad(name, "an array of strings");
        return [.. v.EnumerateArray().Select(e => e.GetString()!)];
    }

    public Rect? OptRect(string name)
    {
        if (!Get(name, out _)) return null;
        var o = Object(name);
        var r = new Rect(o.Coordinate("x"), o.Coordinate("y"), o.Coordinate("width"), o.Coordinate("height"));
        return r.Width > 0 && r.Height > 0 ? r : throw Bad(name, "a rectangle with a positive size");
    }
}
