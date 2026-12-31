namespace Nexora.Host.Tests;

public class GateTests
{
    static int CodeOf(Action a) => Assert.Throws<RpcException>(a).Code;

    [Fact]
    public void StaleEpochIsRefusedAndNewerOneRaises()
    {
        var gate = new Gate(() => { });
        Assert.Equal(5, gate.SetEpoch(5));
        Assert.Equal(5, gate.SetEpoch(3));
        Assert.Equal(ErrorCode.StaleEpoch, CodeOf(() => gate.Enter(4, default)));
        gate.Enter(7, default).Check();
        Assert.Equal(7, gate.Epoch);
    }

    [Fact]
    public void HaltStopsARunningTicketAndReleasesInput()
    {
        var released = 0;
        var gate = new Gate(() => released++);
        var ticket = gate.Enter(1, default);
        released = 0;
        gate.Halt(2);
        Assert.Equal(1, released);
        Assert.Equal(ErrorCode.Halted, CodeOf(ticket.Check));
        Assert.Equal(ErrorCode.Halted, CodeOf(() => gate.Enter(2, default)));
    }

    [Fact]
    public void TicketFromBeforeAHaltStaysDeadAfterResume()
    {
        var gate = new Gate(() => { });
        var ticket = gate.Enter(1, default);
        gate.Halt(null); // The hotkey does not know the epoch.
        gate.Resume(1);
        Assert.Equal(ErrorCode.Halted, CodeOf(ticket.Check));
        gate.Enter(1, default).Check();
    }

    [Fact]
    public void AnOldResumeCannotUndoANewerHalt()
    {
        var gate = new Gate(() => { });
        gate.Halt(9);
        Assert.Equal(ErrorCode.StaleEpoch, CodeOf(() => gate.Resume(8)));
        Assert.True(gate.Halted);
    }

    [Fact]
    public async Task NothingIsInjectedAfterHaltReturned()
    {
        for (var round = 0; round < 50; round++)
        {
            var gate = new Gate(() => { });
            var ticket = gate.Enter(1, default);
            var haltReturned = false;
            var late = 0;
            var typing = Task.Run(() => { try { while (true) ticket.Inject(() => { if (Volatile.Read(ref haltReturned)) late++; }); } catch (RpcException) { } }, TestContext.Current.CancellationToken);
            await Task.Delay(1, TestContext.Current.CancellationToken);
            gate.Halt(2);
            Volatile.Write(ref haltReturned, true);
            await typing;
            Assert.Equal(0, late);
        }
    }

    [Fact]
    public void CancelledTicketStops()
    {
        using var cts = new CancellationTokenSource();
        var ticket = new Gate(() => { }).Enter(1, cts.Token);
        cts.Cancel();
        Assert.Equal(ErrorCode.Cancelled, CodeOf(ticket.Check));
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern nint GetShellWindow();
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hwnd, out int pid);

    [Fact]
    public void WindowsOfTheApplicationItselfAreOutOfReach()
    {
        var hwnd = GetShellWindow();
        Assert.SkipWhen(hwnd == 0, "no desktop");
        InputInjector.GuardTarget(hwnd);
        GetWindowThreadProcessId(hwnd, out var pid);
        InputInjector.Owner = pid;
        try { Assert.Equal(ErrorCode.Failed, CodeOf(() => InputInjector.GuardTarget(hwnd))); }
        finally { InputInjector.Owner = 0; }
    }
}
