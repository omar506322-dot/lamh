using System.Runtime.InteropServices;
using System.Text.Json;

namespace Nexora.Host.Tests;

public class LogicTests
{
    [Theory]
    [InlineData("blender", "Blender 5.3", "Blender Documentation Tools")]
    [InlineData("المفكرة", "المفكره", "مفكرة الصور")]
    [InlineData("vs code", "VS Code", "VS Code Insiders")]
    [InlineData("excel", "Excel", "Excel Viewer")]
    public void BetterNameScoresHigher(string query, string best, string other) => Assert.True(TextMatch.Score(query, best) > TextMatch.Score(query, other));

    [Fact]
    public void UnrelatedNamesDoNotMatch() => Assert.Equal(0, TextMatch.Score("blender", "Calculator"));

    [Theory]
    [InlineData("إعداداتٌ", "اعدادات")]
    [InlineData("مكتبة", "مكتبه")]
    public void ArabicSpellingVariantsAreEqual(string a, string b) => Assert.Equal(TextMatch.Normalise(a), TextMatch.Normalise(b));

    [Fact]
    public void BurstsKeepSurrogatePairsAndText()
    {
        const string text = "abc😀def\r\nمرحبا😀😀x";
        var bursts = InputInjector.Bursts(text).ToList();
        Assert.Equal(text.Replace("\r\n", "\n"), string.Concat(bursts));
        Assert.All(bursts, b => Assert.False(char.IsHighSurrogate(b[^1])));
    }

    [Theory]
    [InlineData(0, 1920)]
    [InlineData(-2560, 4480)]
    [InlineData(-1080, 3000)]
    public void EveryPixelSurvivesNormalisation(int origin, int size)
    {
        // Windows maps the value back by truncating value * size / 65536.
        for (var p = origin; p < origin + size; p++) Assert.Equal(p, origin + (int)((long)InputInjector.Normalise(p, origin, size) * size / 65536));
    }

    [Fact]
    public void TheMouseIsSeenMovingButNeverWaitedFor()
    {
        Assert.InRange(InputInjector.GlideMs(5), 80, 100);
        Assert.InRange(InputInjector.GlideMs(900), 180, 280);
        Assert.Equal(280, InputInjector.GlideMs(5000));
    }

    [Fact]
    public void OwnHotkeysAreReservedAndUnknownKeysRefused()
    {
        Assert.True(KeyMap.IsReserved([KeyMap.Resolve("alt"), KeyMap.Resolve("Ctrl"), KeyMap.Resolve("space")]));
        Assert.False(KeyMap.IsReserved([KeyMap.Resolve("ctrl"), KeyMap.Resolve("n")]));
        Assert.Equal(ErrorCode.InvalidParams, Assert.Throws<RpcException>(() => KeyMap.Resolve("hyper")).Code);
    }

    [Fact]
    public void JitterIsIgnoredAndRealMovementIsNot()
    {
        var m = new MouseActivity();
        Assert.False(m.IsDeliberate(true, false, 100, 100, 0));
        Assert.False(m.IsDeliberate(true, false, 102, 101, 10));
        Assert.False(m.IsDeliberate(true, false, 101, 100, 1000));
        Assert.False(m.IsDeliberate(true, true, 900, 900, 1010)); // Our own movement
        Assert.False(m.IsDeliberate(true, false, 901, 900, 1020));
        Assert.True(m.IsDeliberate(true, false, 921, 900, 1030));
        Assert.True(m.IsDeliberate(false, false, 921, 900, 1040)); // A real click always counts
        Assert.False(m.IsDeliberate(false, true, 921, 900, 1050));
    }

    [Fact]
    public void OurInputWaitsForAGapInTheUsersMovement()
    {
        var down = new HashSet<int>();
        var hand = new UserHand(down.Contains);
        Assert.False(hand.Busy(true, 0));
        hand.Mouse(1000);
        Assert.True(hand.Busy(true, 1100));
        Assert.False(hand.Busy(false, 1100)); // Looking around does not disturb typing
        Assert.False(hand.Busy(true, 1400));
        down.Add('W');
        hand.Key('W', true, 2000);
        Assert.True(hand.Busy(false, 9000)); // Still held
        down.Clear(); // Released where the hook could not see it
        Assert.False(hand.Busy(false, 9000));
    }

    [Fact]
    public void SomebodyWhoNeverLetsGoDoesNotStopTheWorkAndAHaltEndsTheWaiting()
    {
        var hand = new UserHand(_ => true);
        hand.Key('W', true, Environment.TickCount64);
        var gate = new Gate(() => { });
        var clock = System.Diagnostics.Stopwatch.StartNew();
        hand.Yield(gate.Enter(1, CancellationToken.None), mouse: true);
        Assert.InRange(clock.ElapsedMilliseconds, UserHand.MousePatienceMs - 50, UserHand.MousePatienceMs + 1500);
        clock.Restart();
        hand.Yield(gate.Enter(1, CancellationToken.None), mouse: false); // Not before every key again
        Assert.InRange(clock.ElapsedMilliseconds, 0, 500);
        hand = new UserHand(_ => true);
        hand.Key('W', true, Environment.TickCount64);
        var ticket = gate.Enter(1, CancellationToken.None);
        _ = Task.Run(async () => { await Task.Delay(50); gate.Halt(null); });
        clock.Restart();
        Assert.Throws<RpcException>(() => hand.Yield(ticket, mouse: false));
        Assert.InRange(clock.ElapsedMilliseconds, 0, 1500);
    }

    static byte[] Solid(int w, int h, byte v) => [.. Enumerable.Repeat(v, w * h * 4)];
    static void Fill(byte[] p, int w, Rect r, byte v) { for (var y = r.Y; y < r.Bottom; y++) p.AsSpan((y * w + r.X) * 4, r.Width * 4).Fill(v); }

    [Fact]
    public void WatchIgnoresACaretAndSeesADialog()
    {
        const int w = 1920, h = 1080;
        var before = Solid(w, h, 255);
        var caret = (byte[])before.Clone();
        Fill(caret, w, new Rect(500, 500, 2, 24), 0);
        var dialog = (byte[])before.Clone();
        Fill(dialog, w, new Rect(600, 300, 400, 300), 90);
        var none = new bool[TileDiff.Columns * TileDiff.Rows];
        var screen = new Rect(0, 0, w, h);
        byte[] Small(byte[] p) => TileDiff.Downscale(p, w, h);
        Assert.False(TileDiff.IsMeaningful(TileDiff.ChangedTiles(Small(before), Small(caret), none)));
        var changed = TileDiff.ChangedTiles(Small(before), Small(dialog), none);
        Assert.True(TileDiff.IsMeaningful(changed));
        var region = Assert.Single(TileDiff.Regions(changed, screen));
        Assert.True(region.Intersect(new Rect(600, 300, 400, 300)).Area == 400 * 300);
        var masked = TileDiff.TilesUnder([new Rect(600, 300, 400, 300)], screen);
        Assert.False(TileDiff.IsMeaningful(TileDiff.ChangedTiles(Small(before), Small(dialog), masked)));
    }

    static List<OcrWord> Words(params (string, int, int)[] words) => [.. words.Select(w => new OcrWord(w.Item1, new Rect(w.Item2, 10, w.Item3, 20)))];

    [Fact]
    public void OcrMergeTakesEachScriptFromItsRecogniser()
    {
        var merged = OcrMerge.Merge(
            ("ar-SA", [Words(("فتح", 300, 40), ("برنامج", 230, 60), ("81ender", 150, 70), ("الآن", 100, 40))]),
            ("en-US", [Words(("eLi", 300, 40), ("gcU", 230, 60), ("Blender", 150, 70), ("oYl", 100, 40))]));
        Assert.Equal("فتح برنامج Blender الآن", Assert.Single(merged).Text);
        Assert.Equal("ar-SA", merged[0].Language);
    }

    [Fact]
    public void OcrMergeKeepsLatinRunsInsideArabicInOrder()
    {
        var merged = OcrMerge.Merge(("ar-SA", [Words(("افتح", 300, 40))]), ("en-US", [Words(("Unreal", 150, 60), ("Engine", 215, 60))]));
        Assert.Equal("افتح Unreal Engine", Assert.Single(merged).Text);
    }

    [Fact]
    public void OcrWorksWithOneLanguage()
    {
        Assert.Equal("Open file", Assert.Single(OcrMerge.Merge(default, ("en-US", [Words(("Open", 0, 40), ("file", 45, 30))]))).Text);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern nint CommandLineToArgvW(string line, out int count);

    [Fact]
    public void ArgumentsSurviveQuoting()
    {
        string[] args = [@"C:\My Files\", "plain", "", "say \"hi\"", @"tail\\", @"a\""b", "ملف عربي.txt"];
        var argv = CommandLineToArgvW("x.exe " + AppCatalog.CommandLine(args), out var n);
        Assert.Equal(args, Enumerable.Range(1, n - 1).Select(i => Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv, i * 8))));
    }

    [Fact]
    public void ParamsAreValidated()
    {
        var a = new Args(JsonDocument.Parse("""{"epoch":1.5,"x":"1","r":{"x":0,"y":0,"width":0,"height":5}}""").RootElement);
        Assert.Throws<RpcException>(() => a.Epoch());
        Assert.Throws<RpcException>(() => a.Number("x"));
        Assert.Throws<RpcException>(() => a.OptRect("r"));
        Assert.Throws<RpcException>(() => a.String("missing"));
    }

    [Theory]
    [InlineData("chrome", true)]
    [InlineData("vlc", true)]
    [InlineData("Spotify", true)]
    [InlineData("javaw", false)]
    [InlineData("Minecraft.Windows", false)]
    [InlineData("RobloxPlayerBeta", false)]
    [InlineData("Polyboard_", false)]
    [InlineData("blender", false)]
    [InlineData("UnrealEditor", false)]
    public void OnlyProgramsThatPlayVoicesMakeLamhCareful(string process, bool talks) => Assert.Equal(talks, AudioActivity.CanTalk(process));

    [Fact]
    public void WindowTitlesLoseDirectionMarks() => Assert.Equal("نظام NEXORA", Native.StripDirectionMarks("\u202Bنظام NEXORA\u202C"));
}
