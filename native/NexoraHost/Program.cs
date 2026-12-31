using System.Reflection;
using Nexora.Host;

// stdout belongs to the protocol; anything printed by accident must not corrupt it.
Console.SetOut(Console.Error);
Native.timeBeginPeriod(1);

var version = typeof(Gate).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion.Split('+')[0];
if (Array.IndexOf(args, "--owner") is >= 0 and var at && at + 1 < args.Length && int.TryParse(args[at + 1], out var owner)) InputInjector.Owner = owner;
var host = new HostService(version, Console.OpenStandardOutput());
if (args.Contains("--recover")) host.RecoverStuckInput();
host.Run(Console.OpenStandardInput());
// The parent closed the pipe or died: leave at once, even in the middle of an action.
host.Shutdown();
Environment.Exit(0);
