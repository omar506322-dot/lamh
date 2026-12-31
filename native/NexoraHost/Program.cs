using System.Reflection;
using Nexora.Host;

// stdout belongs to the protocol; anything printed by accident must not corrupt it.
Console.SetOut(Console.Error);
Native.timeBeginPeriod(1);

var version = typeof(Gate).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion.Split('+')[0];
var host = new HostService(version, Console.OpenStandardOutput());
if (args.Contains("--recover")) host.RecoverStuckInput();
host.Run(Console.OpenStandardInput());
// The parent closed the pipe or died: leave at once, even in the middle of an action.
host.Shutdown();
Environment.Exit(0);
