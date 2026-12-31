namespace Nexora.Host;

/// <summary>
/// Decides whether a mutating action may still touch the machine. Halt and epoch changes take effect without waiting for
/// the running action: the flags are published first, then the input lock is taken, which is only ever held for one SendInput.
/// </summary>
sealed class Gate(Action releaseHeldInput)
{
    readonly Lock _input = new();
    long _epoch;
    int _haltSerial;
    volatile bool _halted;

    public long Epoch => Interlocked.Read(ref _epoch);
    public bool Halted => _halted;

    public long SetEpoch(long epoch)
    {
        if (Raise(epoch)) lock (_input) releaseHeldInput();
        return Epoch;
    }

    /// <param name="epoch">null when the user halts with the hotkey: the main process then raises the epoch itself.</param>
    public void Halt(long? epoch)
    {
        _halted = true;
        Interlocked.Increment(ref _haltSerial);
        if (epoch is { } e) Raise(e);
        lock (_input) releaseHeldInput();
    }

    public void Resume(long epoch)
    {
        // A resume that was sent before a newer halt must not undo that halt.
        if (epoch < Epoch) throw Stale(epoch);
        Raise(epoch);
        _halted = false;
    }

    public void ReleaseAll() { lock (_input) releaseHeldInput(); }

    public Ticket Enter(long epoch, CancellationToken cancel)
    {
        var ticket = new Ticket(this, epoch, Volatile.Read(ref _haltSerial), cancel);
        if (epoch > Epoch) SetEpoch(epoch);
        ticket.Check();
        return ticket;
    }

    bool Raise(long epoch)
    {
        long seen;
        do { seen = Interlocked.Read(ref _epoch); if (epoch <= seen) return false; }
        while (Interlocked.CompareExchange(ref _epoch, epoch, seen) != seen);
        return true;
    }

    RpcException Stale(long epoch) => new(ErrorCode.StaleEpoch, $"stale epoch {epoch}, current is {Epoch}");

    /// <summary>Permission for one action; every sub-step has to renew it.</summary>
    public sealed class Ticket(Gate gate, long epoch, int haltSerial, CancellationToken cancel)
    {
        public void Check()
        {
            if (gate._halted || Volatile.Read(ref gate._haltSerial) != haltSerial) throw new RpcException(ErrorCode.Halted, "halted");
            if (epoch < gate.Epoch) throw gate.Stale(epoch);
            if (cancel.IsCancellationRequested) throw new RpcException(ErrorCode.Cancelled, "cancelled");
        }

        /// <summary>Checks and injects as one unit, so nothing can be injected after Halt has returned.</summary>
        public void Inject(Action send)
        {
            lock (gate._input) { Check(); send(); }
        }

        /// <summary>Undoing a held key or button is always allowed.</summary>
        public void Release(Action send)
        {
            lock (gate._input) send();
        }

        public void Sleep(int ms)
        {
            for (var left = ms; left > 0; left -= 10) { Check(); Thread.Sleep(Math.Min(left, 10)); }
            Check();
        }
    }
}
