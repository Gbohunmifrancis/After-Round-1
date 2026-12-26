using AfterRound1.Api.Realtime;

namespace AfterRound1.Api.Game;

/// <summary>
/// Vatar's worlds pause the game when the phone goes to the background or their pay sheet opens, and ask that its timers stop until it
/// goes on (docs/vatar.md). A match in which nobody else is waiting then stands still: no clock runs out, the computer makes no move and
/// nobody forfeits. A table with other people plays on.
/// </summary>
public sealed partial class MatchOrchestrator
{
    /// <summary>A game that never comes back doesn't hold its match for ever: after this time the clocks run again.</summary>
    private static readonly TimeSpan MaxPause = TimeSpan.FromMinutes(10);

    /// <summary>Stops the match, or lets it go on. True: it stands still now (never for others' tables or outside a world).</summary>
    public Task<bool> PauseAsync(string matchId, string playerId, bool paused) => WithMatch(matchId, (s, events) =>
    {
        if (!paused && s.FindPlayer(playerId) is not null)
        {
            Resume(s, events);
        }
        else if (paused && s.PausedAt is null && MayPause(s, playerId))
        {
            s.PausedAt = _clock.UtcNow;
            EmitState(s, events);
        }

        return s.IsActive && s.PausedAt is not null;
    });

    private bool MayPause(MatchState s, string playerId) =>
        s.IsActive
        && s.FindPlayer(playerId) is { Abandoned: false }
        && s.Players.All(p => p.IsBot || p.PlayerId == playerId || p.Abandoned || p.SatOut)
        && _store.Players.TryGetValue(playerId, out var who) && who.IsVatar;

    /// <summary>
    /// The match goes on (nothing to do when it wasn't paused). A slap duel the player hadn't pressed in starts over from its intro:
    /// nobody can hit a needle that was already moving when the game came back.
    /// </summary>
    private void Resume(MatchState s, List<GameEvent> events)
    {
        if (!RunClocks(s))
        {
            return;
        }

        if (s.CurrentDuel is { Status: "Live" } d && !PersonPressed(s, d))
        {
            d.SlapperPressMs = d.DefenderPressMs = null;
            s.DuelIndex--;
            StartNextDuel(s, events);
            return;
        }

        EmitState(s, events);
    }

    /// <summary>Every clock of the match goes on with as much time as it had left; false when none had stopped.</summary>
    private bool RunClocks(MatchState s)
    {
        if (s.PausedAt is not { } since)
        {
            return false;
        }

        var stood = _clock.UtcNow - since;
        s.PausedAt = null;
        s.PhaseDeadline += stood;
        s.EndsAt += stood;
        s.LobbyWaitUntil += stood;
        foreach (var a in s.BotActions)
        {
            a.DueAt += stood;
        }

        if (s.Round is { } round)
        {
            foreach (var a in round.Auctions.Values)
            {
                a.ClosesAt += stood;
            }
        }

        foreach (var p in s.Players)
        {
            p.LastSeenAt = _clock.UtcNow;
        }

        return true;
    }

    private static bool PersonPressed(MatchState s, DuelRecord d) =>
        (d.SlapperPressMs is not null && s.FindPlayer(d.SlapperId) is { IsBot: false }) || (d.DefenderPressMs is not null && s.FindPlayer(d.DefenderId) is { IsBot: false });
}
