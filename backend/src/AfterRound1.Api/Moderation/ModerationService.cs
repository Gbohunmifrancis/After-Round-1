using System.Collections.Concurrent;
using AfterRound1.Api.Auth;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Email;
using AfterRound1.Api.Game;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using AfterRound1.Api.Realtime;
using Microsoft.AspNetCore.SignalR;

namespace AfterRound1.Api.Moderation;

public sealed record SuspendRequest(string? Reason, DateTimeOffset? Until, int? Days, bool? Indefinite);
public sealed record ReinstateRequest(string? Reason);

/// <summary>Live SignalR connections per player (all hubs), so a suspension can close them at once.</summary>
public sealed class HubConnections
{
    private readonly ConcurrentDictionary<string, ConcurrentDictionary<string, HubCallerContext>> _byPlayer = new();

    public void Add(string playerId, HubCallerContext context) => _byPlayer.GetOrAdd(playerId, _ => new()).TryAdd(context.ConnectionId, context);

    public void Remove(string playerId, HubCallerContext context)
    {
        if (_byPlayer.TryGetValue(playerId, out var set))
        {
            set.TryRemove(context.ConnectionId, out _);
            if (set.IsEmpty)
            {
                _byPlayer.TryRemove(new KeyValuePair<string, ConcurrentDictionary<string, HubCallerContext>>(playerId, set));
            }
        }
    }

    public int Count(string playerId) => _byPlayer.TryGetValue(playerId, out var set) ? set.Count : 0;

    /// <summary>Closes every live connection of the player; returns how many.</summary>
    public int Abort(string playerId)
    {
        if (!_byPlayer.TryRemove(playerId, out var set))
        {
            return 0;
        }

        foreach (var c in set.Values)
        {
            c.Abort();
        }

        return set.Count;
    }
}

/// <summary>Tracks connections for <see cref="HubConnections"/> and refuses hub calls from a suspended player (every hub).</summary>
public sealed class SuspensionHubFilter(HubConnections connections, InMemoryStore store, ISystemClock clock) : IHubFilter
{
    private bool Suspended(string? playerId) => playerId is not null && store.Players.TryGetValue(playerId, out var p) && p.IsSuspendedAt(clock.UtcNow);

    public async Task OnConnectedAsync(HubLifetimeContext context, Func<HubLifetimeContext, Task> next)
    {
        var id = context.Context.UserIdentifier;
        if (Suspended(id))
        {
            throw new HubException(ModerationService.SuspendedCode);
        }

        if (id is not null)
        {
            connections.Add(id, context.Context);
        }

        await next(context);
    }

    public async Task OnDisconnectedAsync(HubLifetimeContext context, Exception? exception, Func<HubLifetimeContext, Exception?, Task> next)
    {
        if (context.Context.UserIdentifier is { } id)
        {
            connections.Remove(id, context.Context);
        }

        await next(context, exception);
    }

    public async ValueTask<object?> InvokeMethodAsync(HubInvocationContext invocationContext, Func<HubInvocationContext, ValueTask<object?>> next)
    {
        if (Suspended(invocationContext.Context.UserIdentifier))
        {
            invocationContext.Context.Abort();
            throw new HubException(ModerationService.SuspendedCode);
        }

        return await next(invocationContext);
    }
}

/// <summary>
/// Suspensions. An admin suspends a player with a reason, until a date or indefinitely; the player can't sign in or refresh (a clear
/// message with the end date), their sessions are revoked, their access token stops working (checked on every request and hub call),
/// their live connections are closed and they leave matchmaking and live matches. Bots, admins and yourself can't be suspended. A
/// suspension with an end date lifts by itself; <see cref="AccountMaintenance"/> then clears it and sends the welcome-back email.
/// </summary>
public sealed class ModerationService
{
    public const string SuspendedCode = "ACCOUNT_SUSPENDED";

    private readonly PlayerRepository _players;
    private readonly InMemoryStore _store;
    private readonly ISystemClock _clock;
    private readonly Db _db;
    private readonly TokenService _tokens;
    private readonly EmailService _email;
    private readonly HubConnections _connections;
    private readonly IServiceProvider _services;
    private readonly ILogger<ModerationService> _log;

    public ModerationService(PlayerRepository players, InMemoryStore store, ISystemClock clock, Db db, TokenService tokens, EmailService email, HubConnections connections,
        IServiceProvider services, ILogger<ModerationService> log)
    {
        _players = players;
        _store = store;
        _clock = clock;
        _db = db;
        _tokens = tokens;
        _email = email;
        _connections = connections;
        _services = services;
        _log = log;
    }

    public static string UntilText(DateTimeOffset? until) => until is { } u ? $"until {EmailService.When(u)}" : "until further notice";

    /// <summary>The 403 a suspended player gets at sign-in and refresh.</summary>
    public static ApiException Suspended(Player p)
    {
        var reason = string.IsNullOrWhiteSpace(p.SuspensionReason) ? "" : $" Reason: {p.SuspensionReason}";
        return new ApiException(SuspendedCode, $"Your account is suspended {UntilText(p.SuspendedUntil)}.{reason}", 403)
            .With("suspendedUntil", p.SuspendedUntil).With("reason", p.SuspensionReason);
    }

    public Player Suspend(Player actor, string playerId, SuspendRequest req)
    {
        var target = _store.Players.GetValueOrDefault(playerId) ?? throw ApiException.NotFound("Player");
        if (target.IsBot)
        {
            throw new ApiException("BOT_SUSPEND", "Bots can't be suspended. Switch the character off in Catalog instead.", 409);
        }

        if (target.Id == actor.Id)
        {
            throw new ApiException("CANNOT_SUSPEND_SELF", "You can't suspend yourself.", 409);
        }

        if (target.IsAdmin)
        {
            throw new ApiException("ADMIN_SUSPEND", "Admins can't be suspended. Remove their admin role in Players first.", 409);
        }

        var reason = req.Reason?.Trim();
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new ApiException("REASON_REQUIRED", "Give a reason: the player sees it.");
        }

        if (reason.Length > 500)
        {
            reason = reason[..500];
        }

        var now = _clock.UtcNow;
        DateTimeOffset? until = req.Indefinite == true ? null : req.Until ?? (req.Days is { } d ? now.AddDays(d) : null);
        if (req.Indefinite != true && until is null)
        {
            throw new ApiException("UNTIL_REQUIRED", "Pick an end date or suspend indefinitely.");
        }

        if (until is { } u && (u <= now.AddMinutes(1) || u > now.AddYears(10)))
        {
            throw new ApiException("BAD_UNTIL", "The end date must be in the future (and within 10 years).");
        }

        var actorName = $"@{actor.Username ?? actor.Id}";
        _db.Tx(_ =>
        {
            _players.Update(target, p =>
            {
                p.SuspendedAt = now;
                p.SuspendedUntil = until;
                p.SuspensionReason = reason;
                p.SuspendedBy = actorName;
            });
            _email.Send(target, EmailTemplates.AccountSuspended, new Dictionary<string, string> { ["until"] = UntilText(until), ["reason"] = reason },
                $"suspend:{target.Id}:{now.ToUnixTimeMilliseconds()}");
        });
        var revoked = _tokens.RevokeAllFor(target.Id, "suspended");
        _ = AnnounceThenDisconnectAsync(target.Id, until, reason);
        _ = RemoveFromPlayAsync(target.Id);
        _log.LogWarning("{Actor} suspended {PlayerId} {Until}: {Reason} ({Revoked} tokens revoked)", actorName, target.Id, UntilText(until), reason, revoked);
        return target;
    }

    /// <summary>
    /// Automatic, indefinite suspension by the server (no admin actor): a signed-in non-admin probed the admin area. Admins and bots are
    /// never suspended this way; an already-suspended account is left as it is.
    /// </summary>
    public void SuspendBySystem(Player target, string reason)
    {
        if (target.IsBot || target.IsAdmin || target.SuspendedAt is not null)
        {
            return;
        }

        var now = _clock.UtcNow;
        _db.Tx(_ =>
        {
            _players.Update(target, p =>
            {
                p.SuspendedAt = now;
                p.SuspendedUntil = null;
                p.SuspensionReason = reason;
                p.SuspendedBy = "system";
            });
            _email.Send(target, EmailTemplates.AccountSuspended, new Dictionary<string, string> { ["until"] = UntilText(null), ["reason"] = reason },
                $"suspend:{target.Id}:{now.ToUnixTimeMilliseconds()}");
        });
        _tokens.RevokeAllFor(target.Id, "suspended");
        _connections.Abort(target.Id);
        _ = RemoveFromPlayAsync(target.Id);
        _log.LogWarning("System suspended {PlayerId} indefinitely: {Reason}", target.Id, reason);
    }

    /// <summary>The suspended player's open app gets a popup (with the reason) a moment before its live connections are closed.</summary>
    private async Task AnnounceThenDisconnectAsync(string playerId, DateTimeOffset? until, string reason)
    {
        try
        {
            await _services.GetRequiredService<IGameEventPublisher>().PublishToPlayerAsync(playerId, "AccountSuspended",
                new { until, reason, message = $"Your account is suspended {UntilText(until)}." });
            await Task.Delay(1500);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not tell {PlayerId} about the suspension", playerId);
        }

        _connections.Abort(playerId);
    }

    private async Task RemoveFromPlayAsync(string playerId)
    {
        try
        {
            _services.GetRequiredService<MatchmakingService>().Leave(playerId);
            var orchestrator = _services.GetRequiredService<MatchOrchestrator>();
            foreach (var m in orchestrator.All().Where(m => m.IsActive && m.FindPlayer(playerId) is not null).ToList())
            {
                await orchestrator.LeaveAsync(m.MatchId, playerId);
            }
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not remove suspended player {PlayerId} from play", playerId);
        }
    }

    /// <summary>Lifts a suspension (an admin, or the maintenance job when it ended). Sends the welcome-back email.</summary>
    public Player Reinstate(string actor, string playerId, string? reason)
    {
        var target = _store.Players.GetValueOrDefault(playerId) ?? throw ApiException.NotFound("Player");
        if (target.SuspendedAt is not { } since)
        {
            throw new ApiException("NOT_SUSPENDED", "This player isn't suspended.", 409);
        }

        _db.Tx(_ =>
        {
            _players.Update(target, p =>
            {
                p.SuspendedAt = null;
                p.SuspendedUntil = null;
                p.SuspensionReason = null;
                p.SuspendedBy = null;
            });
            _email.Send(target, EmailTemplates.AccountReinstated, null, $"reinstate:{target.Id}:{since.ToUnixTimeMilliseconds()}");
            _services.GetRequiredService<AfterRound1.Api.Economy.NoticeService>().Add(target.Id, "reinstated", "Welcome back! Your account is active again",
                "Thanks for your patience. Play fair and have fun.");
        });
        _log.LogWarning("{Actor} reinstated {PlayerId}{Reason}", actor, target.Id, string.IsNullOrWhiteSpace(reason) ? "" : $": {reason}");
        return target;
    }

    /// <summary>Suspended players right now (and those whose end date passed but aren't cleared yet are left out).</summary>
    public IReadOnlyList<Player> SuspendedPlayers()
    {
        var now = _clock.UtcNow;
        return _store.Players.Values.Where(p => p.IsSuspendedAt(now)).OrderByDescending(p => p.SuspendedAt).ToList();
    }

    /// <summary>Clears suspensions whose end date has passed (audited as "system"). Returns the players reinstated.</summary>
    public IReadOnlyList<string> LiftExpired(Content.ContentService audit)
    {
        var now = _clock.UtcNow;
        var done = new List<string>();
        foreach (var p in _store.Players.Values.Where(p => p.SuspendedAt is not null && p.SuspendedUntil is { } u && u <= now).ToList())
        {
            try
            {
                Reinstate("system", p.Id, "suspension ended");
                audit.Audit("system", "player.reinstate", p.Id, $"@{p.Username ?? p.Id} suspension ended");
                done.Add(p.Id);
            }
            catch (ApiException)
            {
            }
        }

        return done;
    }
}

/// <summary>Every minute: lift suspensions that ended. Every hour: prune old codes, throttle counters and device sightings.</summary>
public sealed class AccountMaintenance(ModerationService moderation, Content.ContentService content, OtpService otp, AuthThrottles throttles, AccountGuard guard,
    ILogger<AccountMaintenance> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var lastPrune = DateTimeOffset.MinValue;
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
            do
            {
                try
                {
                    moderation.LiftExpired(content);
                    if (DateTimeOffset.UtcNow - lastPrune > TimeSpan.FromHours(1))
                    {
                        lastPrune = DateTimeOffset.UtcNow;
                        otp.Prune();
                        throttles.Prune(TimeSpan.FromDays(2));
                        guard.Prune(365);
                    }
                }
                catch (Exception ex)
                {
                    log.LogWarning(ex, "Account maintenance failed");
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException)
        {
        }
    }
}
