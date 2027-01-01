using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32;
using static Nexora.Host.Native;

namespace Nexora.Host;

sealed record AppInfo(string AppId, string Name, string? Path, string? Version);

/// <summary>
/// Installed applications: the shell's AppsFolder (every Start-menu shortcut and Store app, under the name Windows shows)
/// plus shortcuts that exist only on the desktop or the taskbar, programs that only registered an App Path (Chrome without a shortcut, for example) and Unreal Engine versions,
/// which the Epic launcher installs without either.
/// </summary>
sealed class AppCatalog
{
    const string ExePrefix = "exe:";
    const string LinkPrefix = "link:";
    readonly Lock _lock = new();
    List<AppInfo>? _apps;
    long _loadedAt;

    public void Warm() => new Thread(() => { try { Load(0); } catch (Exception e) { Console.Error.WriteLine($"app index: {e.Message}"); } }) { IsBackground = true }.Start();

    List<AppInfo> Load(int maxAgeMs)
    {
        lock (_lock)
        {
            if (_apps is null || Environment.TickCount64 - _loadedAt > maxAgeMs)
            {
                var apps = OnSta(ReadAppsFolder, 15000);
                // The same program usually lies in the Start menu as well; only its name tells, because web apps share one .exe.
                var names = apps.Select(a => TextMatch.Normalise(a.Name)).ToHashSet();
                try { apps.AddRange(OnSta(ReadShortcuts, 15000).Where(a => names.Add(TextMatch.Normalise(a.Name)))); }
                catch (Exception e) { Console.Error.WriteLine($"desktop shortcuts: {e.Message}"); }
                var known = apps.Select(a => a.Path).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
                apps.AddRange(ReadAppPaths().Concat(ReadUnreal()).Where(a => known.Add(a.Path!)));
                _apps = apps;
                _loadedAt = Environment.TickCount64;
            }
            return _apps;
        }
    }

    public List<AppInfo> Search(string query, int limit)
    {
        // Without a name: everything there is, for comparing with what was heard.
        if (query.Length == 0) return [.. Load(10 * 60_000).Take(limit)];
        var hits = Match(Load(10 * 60_000), query);
        // Perhaps it was installed a moment ago.
        if (hits.Count == 0) hits = Match(Load(15_000), query);
        return [.. hits.Take(limit).Select(a => a with { Version = VersionOf(a.Path) })];
    }

    static List<AppInfo> Match(List<AppInfo> apps, string query) =>
        [.. apps.Select(a => (App: a, Score: Math.Max(TextMatch.Score(query, a.Name), ExeScore(query, a))))
            .Where(x => x.Score > 0).OrderByDescending(x => x.Score).ThenBy(x => x.App.Name.Length).Select(x => x.App)];

    /// <summary>Names follow the display language of Windows; the executable and the package id do not.</summary>
    static int ExeScore(string query, AppInfo app) =>
        app.Path is { } p && TextMatch.Normalise(Path.GetFileNameWithoutExtension(p)) == TextMatch.Normalise(query) ? 90
        : query.Contains('.') && app.AppId.StartsWith(query, StringComparison.OrdinalIgnoreCase) ? 90 : 0;

    static string? VersionOf(string? path)
    {
        if (path is null || !File.Exists(path)) return null;
        var info = FileVersionInfo.GetVersionInfo(path);
        return new[] { info.ProductVersion?.Split('+')[0].Trim(), info.FileVersion?.Trim() }.FirstOrDefault(v => !string.IsNullOrEmpty(v));
    }

    static List<AppInfo> ReadAppsFolder()
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")!)!;
        var list = new List<AppInfo>();
        foreach (var item in shell.NameSpace("shell:AppsFolder").Items())
        {
            string id = item.Path, name = item.Name;
            var target = item.ExtendedProperty("System.Link.TargetParsingPath") as string;
            // Uninstallers, readmes and web links share the Start menu with the real applications.
            if (target is not null && !target.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && !target.StartsWith("::")) continue;
            if (id.StartsWith("http", StringComparison.OrdinalIgnoreCase) || name.Contains("uninstall", StringComparison.OrdinalIgnoreCase)) continue;
            list.Add(new AppInfo(id, Native.StripDirectionMarks(name), target?.StartsWith("::") == true ? null : target, null));
        }
        return list;
    }

    /// <summary>What the user sees on the desktop and has pinned to the taskbar: programs, web apps and games of a store.</summary>
    static List<AppInfo> ReadShortcuts()
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")!)!;
        var list = new List<AppInfo>();
        string[] places = [
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")
        ];
        foreach (var place in places.Where(Directory.Exists))
        {
            var folder = shell.NameSpace(place);
            foreach (var file in Directory.EnumerateFiles(place))
            {
                var name = Native.StripDirectionMarks(Path.GetFileNameWithoutExtension(file));
                if (name.Contains("uninstall", StringComparison.OrdinalIgnoreCase)) continue;
                if (file.EndsWith(".url", StringComparison.OrdinalIgnoreCase))
                {
                    // Games of Steam and Epic, and web pages. Other schemes could start anything.
                    var url = File.ReadLines(file).FirstOrDefault(l => l.StartsWith("URL=", StringComparison.OrdinalIgnoreCase))?[4..] ?? "";
                    if (new[] { "https://", "http://", "steam://rungameid/", "com.epicgames.launcher://apps/" }.Any(s => url.StartsWith(s, StringComparison.OrdinalIgnoreCase))) list.Add(new AppInfo(LinkPrefix + file, name, null, null));
                }
                else if (file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) list.Add(new AppInfo(ExePrefix + file, name, file, null));
                else if (file.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))
                {
                    var target = folder?.ParseName(Path.GetFileName(file))?.ExtendedProperty("System.Link.TargetParsingPath") as string;
                    // Shortcuts to documents, folders and scripts are files, not programs.
                    if (target?.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) == true) list.Add(new AppInfo(LinkPrefix + file, name, target, null));
                }
            }
        }
        return list;
    }

    static IEnumerable<AppInfo> ReadAppPaths()
    {
        foreach (var hive in (RegistryKey[])[Registry.CurrentUser, Registry.LocalMachine])
        {
            using var root = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths");
            foreach (var key in root?.GetSubKeyNames() ?? [])
            {
                using var entry = root!.OpenSubKey(key);
                var exe = Environment.ExpandEnvironmentVariables(entry?.GetValue(null) as string ?? "").Trim('"', ' ');
                if (!exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || !File.Exists(exe)) continue;
                if (exe.Contains(@"\WindowsApps\", StringComparison.OrdinalIgnoreCase)) continue; // Store apps start by id, not by file.
                var name = FileVersionInfo.GetVersionInfo(exe).FileDescription;
                yield return new AppInfo(ExePrefix + exe, string.IsNullOrWhiteSpace(name) ? Path.GetFileNameWithoutExtension(exe) : name.Trim(), exe, null);
            }
        }
    }

    static IEnumerable<AppInfo> ReadUnreal()
    {
        var file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), @"Epic\UnrealEngineLauncher\LauncherInstalled.dat");
        if (!File.Exists(file)) yield break;
        List<string> roots = [];
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(file));
            foreach (var item in doc.RootElement.GetProperty("InstallationList").EnumerateArray())
                if (item.GetProperty("AppName").GetString() is { } n && n.StartsWith("UE_") && item.GetProperty("InstallLocation").GetString() is { } root) roots.Add(root);
        }
        catch (Exception e) when (e is JsonException or IOException or KeyNotFoundException or UnauthorizedAccessException) { Console.Error.WriteLine($"Epic manifest: {e.Message}"); }
        foreach (var root in roots)
        {
            var exe = Path.Combine(root, @"Engine\Binaries\Win64\UnrealEditor.exe");
            if (File.Exists(exe)) yield return new AppInfo(ExePrefix + exe, "Unreal Engine " + Path.GetFileName(root).Replace("UE_", ""), exe, null);
        }
    }

    public int? Launch(Gate.Ticket ticket, string? appId, string? path, string[] args, string? cwd)
    {
        if (appId is null == path is null) throw new RpcException(ErrorCode.InvalidParams, "exactly one of appId and path is required");
        ticket.Check();
        if (appId is not null)
        {
            var known = Load(int.MaxValue).FirstOrDefault(a => a.AppId == appId) ?? throw new RpcException(ErrorCode.NotFound, $"application '{appId}' is not installed");
            if (appId.Contains('!')) return OnSta(() => ActivateStoreApp(appId, args), 15000);
            // The Start-menu entry may carry its own arguments, so it is only bypassed when there is something to pass.
            if (args.Length == 0 && !appId.StartsWith(ExePrefix)) return OnSta(() => ShellExecute(@"shell:AppsFolder\" + appId, [], cwd), 15000);
            if (args.Length == 0 && appId.StartsWith(LinkPrefix))
            {
                var link = appId[LinkPrefix.Length..];
                if (!File.Exists(link)) throw new RpcException(ErrorCode.NotFound, "the shortcut is gone");
                return OnSta(() => ShellExecute(link, [], cwd), 15000);
            }
            path = known.Path ?? throw new RpcException(ErrorCode.Failed, "this application cannot be started with a file");
        }
        if (!File.Exists(path)) throw new RpcException(ErrorCode.NotFound, $"'{path}' does not exist");
        return OnSta(() => ShellExecute(path!, args, cwd ?? Path.GetDirectoryName(path)), 15000);
    }

    static int? ShellExecute(string file, string[] args, string? cwd)
    {
        var info = new SHELLEXECUTEINFO { Mask = 0x40 | 0x400 | 0x100, File = file, Parameters = args.Length == 0 ? null : CommandLine(args), Directory = cwd, Show = 1 };
        info.Size = Marshal.SizeOf(info);
        if (!ShellExecuteExW(ref info))
        {
            var error = Marshal.GetLastWin32Error();
            throw error == 1223 ? new RpcException(ErrorCode.Elevated, "the administrator prompt was declined") : new RpcException(ErrorCode.Failed, $"Windows could not start it (error {error})");
        }
        if (info.Process == 0) return null;
        try { return GetProcessId(info.Process); } finally { CloseHandle(info.Process); }
    }

    /// <summary>Quotes arguments the way CommandLineToArgvW reads them back.</summary>
    public static string CommandLine(IEnumerable<string> args) => string.Join(' ', args.Select(a =>
    {
        if (a.Length > 0 && !a.Any(c => char.IsWhiteSpace(c) || c == '"')) return a;
        var sb = new System.Text.StringBuilder("\"");
        var slashes = 0;
        foreach (var c in a)
        {
            if (c == '\\') { slashes++; continue; }
            sb.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c);
            slashes = 0;
        }
        return sb.Append('\\', slashes * 2).Append('"').ToString();
    }));

    static int? ActivateStoreApp(string aumid, string[] args)
    {
        var manager = (IApplicationActivationManager)new ApplicationActivationManager();
        var hr = manager.ActivateApplication(aumid, args.Length == 0 ? null : CommandLine(args), 0, out var pid);
        return hr >= 0 ? pid : throw new RpcException(ErrorCode.Failed, $"Windows could not start it (0x{hr:X8})");
    }

    [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IApplicationActivationManager
    {
        [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string aumid, [MarshalAs(UnmanagedType.LPWStr)] string? arguments, int options, out int pid);
    }
    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class ApplicationActivationManager;

    /// <summary>Shell calls need an STA thread, and a dead network path must not hold the action queue.</summary>
    static T OnSta<T>(Func<T> work, int timeoutMs)
    {
        var done = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() => { try { done.SetResult(work()); } catch (Exception e) { done.SetException(e); } }) { IsBackground = true, Name = "shell" };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        if (Task.WaitAny([done.Task], timeoutMs) < 0) throw new RpcException(ErrorCode.Timeout, "the Windows shell did not answer in time");
        return done.Task.GetAwaiter().GetResult();
    }
}
