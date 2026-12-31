using System.Runtime.InteropServices;
using static Nexora.Host.Native;

namespace Nexora.Host;

sealed record SystemSample(long At, double AppMemoryMb, double SystemMemoryUsedMb, double SystemMemoryTotalMb, double CpuPercent, double? GpuPercent, double? GpuMemoryMb);

/// <summary>GPU figures come from NVML, the library behind nvidia-smi: a call costs microseconds instead of starting a process.</summary>
sealed class Metrics
{
    const double Mb = 1024 * 1024;
    readonly Lock _lock = new();
    readonly int _rootPid;
    readonly nint _gpu;
    (long Idle, long Total) _last;

    public Metrics()
    {
        // The application is the process that started us, with everything it started.
        _rootPid = ProcessTree().FirstOrDefault(p => p.Pid == Environment.ProcessId).Parent is var parent and > 0 ? parent : Environment.ProcessId;
        _last = Cpu();
        _gpu = OpenGpu();
    }

    public SystemSample Sample()
    {
        lock (_lock)
        {
            var status = new MEMORYSTATUSEX();
            unsafe { status.Length = (uint)sizeof(MEMORYSTATUSEX); }
            GlobalMemoryStatusEx(ref status);
            var now = Cpu();
            var total = now.Total - _last.Total;
            var cpu = total <= 0 ? 0 : 100.0 * (total - (now.Idle - _last.Idle)) / total;
            // Two calls in quick succession would otherwise measure nothing but noise.
            if (total > 1_000_000) _last = now;
            var (gpu, gpuMemory) = Gpu();
            return new SystemSample(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Round(AppMemory()), Round((status.TotalPhys - status.AvailPhys) / Mb), Round(status.TotalPhys / Mb), Round(Math.Clamp(cpu, 0, 100)), gpu, gpuMemory);
        }
    }

    static double Round(double v) => Math.Round(v, 1);

    static (long Idle, long Total) Cpu()
    {
        GetSystemTimes(out var idle, out var kernel, out var user);
        return (idle, kernel + user); // Kernel time already contains idle time.
    }

    unsafe double AppMemory()
    {
        var tree = ProcessTree();
        var ours = new HashSet<int> { _rootPid };
        for (var grew = true; grew;)
        {
            grew = false;
            foreach (var (pid, parent) in tree) if (ours.Contains(parent) && ours.Add(pid)) grew = true;
        }
        double bytes = 0;
        foreach (var pid in ours)
        {
            var process = OpenProcess(0x1000, false, pid);
            if (process == 0) continue;
            var c = new PROCESS_MEMORY_COUNTERS_EX2 { Size = (uint)sizeof(PROCESS_MEMORY_COUNTERS_EX2) };
            if (K32GetProcessMemoryInfo(process, &c, sizeof(PROCESS_MEMORY_COUNTERS_EX2))) bytes += c.PrivateWs;
            CloseHandle(process);
        }
        return bytes / Mb;
    }

    static unsafe List<(int Pid, int Parent)> ProcessTree()
    {
        var list = new List<(int, int)>();
        var snapshot = CreateToolhelp32Snapshot(2, 0);
        if (snapshot == -1) return list;
        var entry = new PROCESSENTRY32W { Size = sizeof(PROCESSENTRY32W) };
        for (var more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry)) list.Add((entry.Pid, entry.ParentPid));
        CloseHandle(snapshot);
        return list;
    }

    [StructLayout(LayoutKind.Sequential)] struct NvmlUtilization { public uint Gpu, Memory; }
    [StructLayout(LayoutKind.Sequential)] struct NvmlMemory { public ulong Total, Free, Used; }
    [DllImport("nvml.dll")] static extern int nvmlInit_v2();
    [DllImport("nvml.dll")] static extern int nvmlDeviceGetHandleByIndex_v2(uint index, out nint device);
    [DllImport("nvml.dll")] static extern int nvmlDeviceGetUtilizationRates(nint device, out NvmlUtilization utilization);
    [DllImport("nvml.dll")] static extern int nvmlDeviceGetMemoryInfo(nint device, out NvmlMemory memory);

    static nint OpenGpu()
    {
        try { return nvmlInit_v2() == 0 && nvmlDeviceGetHandleByIndex_v2(0, out var device) == 0 ? device : 0; }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException) { return 0; } // No NVIDIA driver: reported as null.
    }

    (double?, double?) Gpu()
    {
        if (_gpu == 0) return (null, null);
        return (nvmlDeviceGetUtilizationRates(_gpu, out var u) == 0 ? u.Gpu : null, nvmlDeviceGetMemoryInfo(_gpu, out var m) == 0 ? Round(m.Used / Mb) : null);
    }
}
