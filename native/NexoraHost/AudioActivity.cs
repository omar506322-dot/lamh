using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Nexora.Host;

/// <summary>
/// Tells how loud the other programs of this PC play, so that a video is not taken for the user. Reads the meters that
/// Windows shows in its volume mixer: numbers only, no sound is ever captured.
/// </summary>
sealed class AudioActivity(Action<double> onLevel) : IDisposable
{
    const int EveryMs = 100;
    /// <summary>Quieter than this nobody hears; many programs keep a silent stream open.</summary>
    const double Audible = 0.004;
    /// <summary>Mixers pass on what others play and the microphone itself: counting them would count the user.</summary>
    static readonly string[] Mixers = ["voicemeeter", "audiodg", "equalizerapo", "nvcontainer", "nvidia broadcast", "steelseriessonar"];

    /// <summary>
    /// Only what can carry somebody's voice counts. The music and the footsteps of a game are no sentence, and counting them
    /// made the user unheard in every game.
    /// </summary>
    static readonly string[] Talkers = ["chrome", "msedge", "firefox", "opera", "brave", "vivaldi", "arc", "zen", "iexplore", "waterfox", "librewolf", "thorium", "yandex",
        "vlc", "mpc-", "mpv", "potplayer", "kodi", "plex", "stremio", "netflix", "spotify", "itunes", "applemusic", "deezer", "anghami", "aimp", "winamp", "foobar",
        "discord", "teams", "zoom", "skype", "whatsapp", "telegram", "signal", "slack", "viber", "messenger", "webex", "tiktok",
        "player", "video", "music", "media", "radio", "tube", "browser", "stream", "podcast"];

    readonly Lock _lock = new();
    CancellationTokenSource? _stop;

    public object Watch(bool enabled)
    {
        lock (_lock)
        {
            if (enabled == _stop is not null) return new { enabled };
            _stop?.Cancel();
            _stop = null;
            if (!enabled) return new { enabled };
            _stop = new CancellationTokenSource();
            var token = _stop.Token;
            var thread = new Thread(() => Run(token)) { IsBackground = true, Name = "audio-activity", Priority = ThreadPriority.BelowNormal };
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
        }
        return new { enabled };
    }

    public void Dispose() => Watch(false);

    void Run(CancellationToken stop)
    {
        var last = 0.0;
        var ours = Environment.ProcessId is var me ? ParentOf(me) : 0;
        var sessions = new List<Session>();
        var listed = 0L;
        while (!stop.IsCancellationRequested)
        {
            var level = 0.0;
            try
            {
                // Programs come and go, and another device may have become the default.
                if (sessions.Count == 0 && listed == 0 || Environment.TickCount64 - listed >= 1000)
                {
                    Release(sessions);
                    List(sessions, ours);
                    listed = Environment.TickCount64;
                }
                foreach (var s in sessions) level = Math.Max(level, s.Peak());
            }
            catch (Exception e) when (e is COMException or InvalidCastException)
            {
                // The audio service restarts, or the device was unplugged between two readings.
                Release(sessions);
                listed = Environment.TickCount64;
            }
            level = level < Audible ? 0 : Math.Round(Math.Min(1, level), 3);
            if (level > 0 || last > 0) onLevel(level);
            last = level;
            stop.WaitHandle.WaitOne(EveryMs);
        }
        Release(sessions);
        if (last > 0) onLevel(0);
    }

    sealed record Session(IAudioMeterInformation Meter, ISimpleAudioVolume Volume)
    {
        public double Peak()
        {
            Marshal.ThrowExceptionForHR(Meter.GetPeakValue(out var peak));
            if (peak < Audible) return 0;
            // Muted in the mixer, or turned down to nothing.
            return Volume.GetMute(out var mute) == 0 && mute || Volume.GetMasterVolume(out var volume) == 0 && volume < 0.01 ? 0 : peak;
        }
    }

    static void Release(List<Session> sessions)
    {
        // Both interfaces belong to one object.
        foreach (var s in sessions) Marshal.ReleaseComObject(s.Meter);
        sessions.Clear();
    }

    static void List(List<Session> into, int ours)
    {
        var names = new Dictionary<int, bool>();
        var devices = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        try
        {
            // Every active output: a video may play on the screen's speakers while the default is a headset.
            Marshal.ThrowExceptionForHR(devices.EnumAudioEndpoints(0, 1, out var list));
            Marshal.ThrowExceptionForHR(list.GetCount(out var count));
            for (var i = 0; i < count; i++)
            {
                if (list.Item(i, out var device) != 0) continue;
                try { ListDevice(device, into, ours, names); }
                finally { Marshal.ReleaseComObject(device); }
            }
            Marshal.ReleaseComObject(list);
        }
        finally { Marshal.ReleaseComObject(devices); }
    }

    static void ListDevice(IMMDevice device, List<Session> into, int ours, Dictionary<int, bool> names)
    {
        if (Muted(device)) return;
        var id = typeof(IAudioSessionManager2).GUID;
        if (device.Activate(ref id, 23, 0, out var o) != 0) return;
        var manager = (IAudioSessionManager2)o;
        try
        {
            if (manager.GetSessionEnumerator(out var sessions) != 0) return;
            sessions.GetCount(out var count);
            for (var i = 0; i < count; i++)
            {
                if (sessions.GetSession(i, out var control) != 0) continue;
                var c = (IAudioSessionControl2)control;
                if (c.GetState(out var state) != 0 || state != 1 || c.GetProcessId(out var pid) < 0 || Skip(pid, ours, names)) Marshal.ReleaseComObject(control);
                else into.Add(new Session((IAudioMeterInformation)control, (ISimpleAudioVolume)control));
            }
            Marshal.ReleaseComObject(sessions);
        }
        finally { Marshal.ReleaseComObject(manager); }
    }

    static bool Muted(IMMDevice device)
    {
        var id = typeof(IAudioEndpointVolume).GUID;
        if (device.Activate(ref id, 23, 0, out var o) != 0) return false;
        var volume = (IAudioEndpointVolume)o;
        var off = volume.GetMute(out var mute) == 0 && mute || volume.GetMasterVolumeLevelScalar(out var level) == 0 && level < 0.005f;
        Marshal.ReleaseComObject(volume);
        return off;
    }

    static bool Skip(int pid, int ours, Dictionary<int, bool> names)
    {
        if (names.TryGetValue(pid, out var skip)) return skip;
        // Our own voice comes from a child of the application (the audio service process of Chromium).
        skip = pid == Environment.ProcessId || pid == ours || pid != 0 && ParentOf(pid) == ours;
        if (!skip && pid != 0)
        {
            try
            {
                using var p = Process.GetProcessById(pid);
                skip = !CanTalk(p.ProcessName);
            }
            catch (Exception e) when (e is ArgumentException or InvalidOperationException) { skip = true; } // It has just ended.
        }
        return names[pid] = skip;
    }

    internal static bool CanTalk(string process)
    {
        bool Has(string part) => process.Contains(part, StringComparison.OrdinalIgnoreCase);
        // Roblox and others call their game "…Player".
        return !Mixers.Any(Has) && !Has("roblox") && !Has("vmware") && Talkers.Any(t => t.Length > 3 ? Has(t) : process.Equals(t, StringComparison.OrdinalIgnoreCase));
    }

    static unsafe int ParentOf(int pid)
    {
        var process = OpenProcess(0x1000, false, pid);
        if (process == 0) return 0;
        var info = stackalloc nint[6];
        var status = NtQueryInformationProcess(process, 0, info, 6 * sizeof(nint), out _);
        CloseHandle(process);
        return status == 0 ? (int)info[5] : 0;
    }

    [DllImport("ntdll.dll")] static extern unsafe int NtQueryInformationProcess(nint process, int kind, nint* info, int size, out int written);
    [DllImport("kernel32.dll")] static extern nint OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(nint handle);

    // ── Windows Core Audio (mmdeviceapi.h, audiopolicy.h, endpointvolume.h) ──

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator;

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int state, out IMMDeviceCollection devices); }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int Item(int index, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice { [PreserveSig] int Activate(ref Guid id, int context, nint parameters, [MarshalAs(UnmanagedType.IUnknown)] out object o); }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(nint id, int flags, out nint control);
        [PreserveSig] int GetSimpleAudioVolume(nint id, int flags, out nint volume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object control);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out nint name);
        [PreserveSig] int SetDisplayName(nint name, nint context);
        [PreserveSig] int GetIconPath(out nint path);
        [PreserveSig] int SetIconPath(nint path, nint context);
        [PreserveSig] int GetGroupingParam(out Guid group);
        [PreserveSig] int SetGroupingParam(ref Guid group, nint context);
        [PreserveSig] int RegisterAudioSessionNotification(nint events);
        [PreserveSig] int UnregisterAudioSessionNotification(nint events);
        [PreserveSig] int GetSessionIdentifier(out nint id);
        [PreserveSig] int GetSessionInstanceIdentifier(out nint id);
        [PreserveSig] int GetProcessId(out int pid);
    }

    [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float peak); }

    [ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ISimpleAudioVolume
    {
        [PreserveSig] int SetMasterVolume(float level, nint context);
        [PreserveSig] int GetMasterVolume(out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, nint context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(nint notify);
        [PreserveSig] int UnregisterControlChangeNotify(nint notify);
        [PreserveSig] int GetChannelCount(out uint count);
        [PreserveSig] int SetMasterVolumeLevel(float level, nint context);
        [PreserveSig] int SetMasterVolumeLevelScalar(float level, nint context);
        [PreserveSig] int GetMasterVolumeLevel(out float level);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig] int SetChannelVolumeLevel(uint channel, float level, nint context);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, nint context);
        [PreserveSig] int GetChannelVolumeLevel(uint channel, out float level);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, nint context);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
    }
}
