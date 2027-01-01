namespace Nexora.Host;

/// <summary>
/// Whether the user is using the mouse or the keyboard at this moment. Their hand never ends the work: our input waits for
/// the next gap, so that two people do not type into each other, and then goes on.
/// </summary>
/// <param name="isDown">Whether a key is physically down. A release on the lock screen or in a program of the administrator never reaches the hook.</param>
sealed class UserHand(Func<int, bool> isDown)
{
    /// <summary>A gap this long is a pause between two movements, not one inside a movement.</summary>
    const int KeyGapMs = 180, MouseGapMs = 260;
    /// <summary>Somebody who walks through a game never lets go; after this the work goes on beside them.</summary>
    public const int KeyPatienceMs = 2500, MousePatienceMs = 2000;
    /// <summary>Having waited in vain once, it does not wait before every one of the next hundred keys again.</summary>
    const int BesideMs = 15_000;

    readonly Lock _lock = new();
    readonly HashSet<int> _held = [];
    long _key = long.MinValue / 2, _mouse = long.MinValue / 2;

    long _besideUntil;

    public void Key(int vk, bool down, long now)
    {
        lock (_lock) { _key = now; if (down) _held.Add(vk); else _held.Remove(vk); }
    }

    public void Mouse(long now) { lock (_lock) _mouse = now; }

    public bool Busy(bool mouse, long now)
    {
        lock (_lock)
        {
            _held.RemoveWhere(vk => !isDown(vk));
            return _held.Count > 0 || now - _key < KeyGapMs || (mouse && now - _mouse < MouseGapMs);
        }
    }

    /// <summary>Waits for the gap; a halt ends the waiting at once.</summary>
    public void Yield(Gate.Ticket ticket, bool mouse)
    {
        var until = Environment.TickCount64 + (mouse ? MousePatienceMs : KeyPatienceMs);
        while (Environment.TickCount64 is var now && now >= Volatile.Read(ref _besideUntil) && Busy(mouse, now))
        {
            if (now >= until) { Volatile.Write(ref _besideUntil, now + BesideMs); return; }
            ticket.Sleep(10);
        }
    }
}
