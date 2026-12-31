namespace Nexora.Host;

/// <summary>Key names to virtual keys. Letters are VK_A..VK_Z, so shortcuts work whatever keyboard layout is active.</summary>
static class KeyMap
{
    public readonly record struct Key(ushort Vk, bool Extended);

    static readonly Dictionary<string, Key> Named = Build();

    static Dictionary<string, Key> Build()
    {
        var map = new Dictionary<string, Key>(StringComparer.OrdinalIgnoreCase);
        void Add(ushort vk, bool extended, params string[] names) { foreach (var n in names) map[n] = new Key(vk, extended); }
        Add(0xA2, false, "ctrl", "control");
        Add(0xA0, false, "shift");
        Add(0xA4, false, "alt", "option");
        Add(0x5B, true, "win", "windows", "meta", "super", "cmd");
        Add(0x0D, false, "enter", "return");
        Add(0x1B, false, "esc", "escape");
        Add(0x09, false, "tab");
        Add(0x20, false, "space", "spacebar");
        Add(0x08, false, "backspace");
        Add(0x2E, true, "delete", "del");
        Add(0x2D, true, "insert", "ins");
        Add(0x24, true, "home");
        Add(0x23, true, "end");
        Add(0x21, true, "pageup", "pgup");
        Add(0x22, true, "pagedown", "pgdn");
        Add(0x25, true, "left", "arrowleft");
        Add(0x26, true, "up", "arrowup");
        Add(0x27, true, "right", "arrowright");
        Add(0x28, true, "down", "arrowdown");
        Add(0x2C, true, "printscreen", "prtsc");
        Add(0x5D, true, "menu", "contextmenu");
        Add(0xBB, false, "plus", "+", "=", "equals");
        Add(0xBD, false, "minus", "-");
        Add(0xBC, false, ",", "comma");
        Add(0xBE, false, ".", "period");
        Add(0xBF, false, "/", "slash");
        Add(0xBA, false, ";");
        Add(0xDE, false, "'");
        Add(0xDB, false, "[");
        Add(0xDD, false, "]");
        Add(0xDC, false, "\\");
        Add(0xC0, false, "`");
        Add(0xB3, true, "playpause", "mediaplaypause");
        Add(0xB0, true, "nexttrack", "medianexttrack");
        Add(0xB1, true, "prevtrack", "mediaprevioustrack");
        Add(0xAF, true, "volumeup");
        Add(0xAE, true, "volumedown");
        Add(0xAD, true, "volumemute", "mute");
        for (var c = 'a'; c <= 'z'; c++) Add((ushort)char.ToUpperInvariant(c), false, c.ToString());
        for (var c = '0'; c <= '9'; c++) Add(c, false, c.ToString());
        for (var i = 1; i <= 24; i++) Add((ushort)(0x6F + i), false, "f" + i);
        return map;
    }

    public static Key Resolve(string name) =>
        Named.TryGetValue(name.Trim(), out var key) || (name == " " && Named.TryGetValue("space", out key))
            ? key
            : throw new RpcException(ErrorCode.InvalidParams, $"unknown key '{name}'");

    public static bool IsModifier(ushort vk) => vk is 0xA2 or 0xA0 or 0xA4 or 0x5B;

    /// <summary>Our own global hotkeys: injecting them would make the assistant press its own emergency stop.</summary>
    public static bool IsReserved(IReadOnlyCollection<Key> keys) =>
        keys.Any(k => k.Vk == 0xA2) && keys.Any(k => k.Vk == 0xA4) && keys.Any(k => k.Vk is 0x20 or 'N');
}
