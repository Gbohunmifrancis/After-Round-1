using System.Diagnostics;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;

namespace AfterRound1.LoadTest;

/// <summary>
/// One simulated player, doing what the web client does: a guest session, one lobby hub connection for the whole session (heartbeat every
/// 30 s), page views with think time (home, leaderboard, players, story, profile; each joins/leaves its live topic on the lobby hub when
/// the server supports it), and, for the playing share, computer matches played to the end over the match hub (target, lock, fingers,
/// lock, slap duel presses), with the client's 8 s REST refresh of the match while it is open.
/// </summary>
public sealed class VirtualUser
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly (string Page, int Weight)[] Pages = { ("home", 40), ("leaderboard", 20), ("players", 15), ("story", 15), ("profile", 10) };

    private readonly int _index;
    private readonly Options _o;
    private readonly HttpClient _http;
    private readonly HttpMessageHandler _hubHandler;
    private readonly Metrics _m;
    private readonly Shared _shared;
    private readonly Random _rng;
    private string _token = "";
    private string _me = "";
    private HubConnection? _lobby;
    private bool _watchSupported = true;

    public VirtualUser(int index, Options o, HttpClient http, HttpMessageHandler hubHandler, Metrics m, Shared shared)
    {
        _index = index;
        _o = o;
        _http = http;
        _hubHandler = hubHandler;
        _m = m;
        _shared = shared;
        _rng = new Random(o.Seed * 7919 + index);
    }

    /// <summary>The playing share, spread evenly over the ramp (every user index gets the same chance).</summary>
    public bool Plays => (int)((uint)(_index * 2654435761u) % 100) < _o.PlayPercent;

    public async Task RunAsync(CancellationToken ct)
    {
        try
        {
            var session = await Send(HttpMethod.Post, "/api/v1/auth/guest", "POST /auth/guest", new { displayName = $"LT {_index}" }, auth: false, ct);
            if (session is not { } s)
            {
                _m.Count("vu.session_failed");
                return;
            }

            _token = s.GetProperty("accessToken").GetString()!;
            _me = s.GetProperty("player").GetProperty("id").GetString()!;
            Interlocked.Increment(ref _shared.Users);

            await ConnectLobby(ct);
            using var heartbeat = new Timer(_ => _ = Heartbeat(), null, TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(30));
            // Spread the first actions so a ramp does not fire every user's first page at once.
            await Task.Delay(_rng.Next(0, 3000), ct);
            while (!ct.IsCancellationRequested)
            {
                if (Plays && _rng.Next(100) < 85)
                {
                    await Page("home", short_: true, ct);
                    await PlayMatch(ct);
                }
                else
                {
                    await Page(Pick(), short_: false, ct);
                }
            }
        }
        catch (OperationCanceledException)
        {
        }
        catch (Exception ex)
        {
            _m.Error($"vu crashed: {ex.GetType().Name}");
        }
        finally
        {
            if (_lobby is not null)
            {
                if (_lobby.State == HubConnectionState.Connected)
                {
                    Interlocked.Decrement(ref _shared.LobbyConnected);
                }

                try
                {
                    await _lobby.DisposeAsync();
                }
                catch
                {
                    // shutting down
                }
            }
        }
    }

    private string Pick()
    {
        var roll = _rng.Next(Pages.Sum(p => p.Weight));
        foreach (var (page, weight) in Pages)
        {
            if ((roll -= weight) < 0)
            {
                return page;
            }
        }

        return "home";
    }

    // ------------------------------------------------------------------ pages

    private async Task Page(string page, bool short_, CancellationToken ct)
    {
        string? topic = null;
        switch (page)
        {
            case "home":
                await Get("/api/v1/me", "GET /me", ct);
                await Get("/api/v1/players/directory?status=online&take=12", "GET /players/directory", ct);
                await Get("/api/v1/rooms", "GET /rooms", ct);
                topic = "presence";
                break;
            case "leaderboard":
                await Get("/api/v1/leaderboards?scope=weekly", "GET /leaderboards", ct);
                topic = "leaderboard:weekly";
                break;
            case "players":
                await Get("/api/v1/players/directory?status=online&take=30", "GET /players/directory", ct);
                topic = "presence";
                break;
            case "story":
                await Get("/api/v1/story", "GET /story", ct);
                await Get("/api/v1/story/clans/board?period=weekly", "GET /story/clans/board", ct);
                topic = "clanboard";
                break;
            case "profile":
                await Get("/api/v1/me", "GET /me", ct);
                await Get("/api/v1/me/matches?take=20", "GET /me/matches", ct);
                break;
        }

        await Watch(topic, true);
        try
        {
            var think = short_ ? _rng.NextDouble() * 2 : Exp(_o.ThinkSeconds);
            await Task.Delay(TimeSpan.FromSeconds(Math.Min(think, _o.ThinkSeconds * 4)), ct);
        }
        finally
        {
            await Watch(topic, false);
        }
    }

    private double Exp(double mean) => -mean * Math.Log(1 - _rng.NextDouble());

    private async Task Watch(string? topic, bool on)
    {
        if (topic is null || !_watchSupported || _o.Watch == "off" || _lobby is not { State: HubConnectionState.Connected } lobby)
        {
            return;
        }

        var name = on ? "Watch" : "Unwatch";
        var sw = Stopwatch.StartNew();
        try
        {
            await lobby.InvokeAsync(name, topic);
            _m.Request($"hub lobby.{name}", sw.Elapsed.TotalMilliseconds, null);
        }
        catch (Exception ex) when (ex.Message.Contains("does not exist", StringComparison.OrdinalIgnoreCase) || ex.Message.Contains("Method", StringComparison.Ordinal))
        {
            // Server without topic groups (before the fix): everyone gets every broadcast anyway.
            _watchSupported = false;
            _shared.WatchUnsupported = true;
        }
        catch (Exception ex)
        {
            _m.Request($"hub lobby.{name}", sw.Elapsed.TotalMilliseconds, ex.GetType().Name);
        }
    }

    // ------------------------------------------------------------------ lobby hub

    private HubConnection BuildHub(string path) => new HubConnectionBuilder()
        .WithUrl(new Uri(_o.BaseUri, path), h =>
        {
            h.AccessTokenProvider = () => Task.FromResult<string?>(_token);
            h.HttpMessageHandlerFactory = _ => new NonDisposingHandler(_hubHandler);
            h.Transports = HttpTransportType.WebSockets;
        })
        .Build();

    private async Task ConnectLobby(CancellationToken ct)
    {
        var lobby = BuildHub("/hubs/lobby");
        lobby.On<JsonElement>("LobbyEvent", e =>
        {
            var type = e.TryGetProperty("type", out var t) ? t.GetString() ?? "?" : "?";
            _m.Count($"lobby event {type}");
            _m.EventBytes(type, e.GetRawText().Length);
            if (e.TryGetProperty("serverTime", out var st) && st.TryGetDateTimeOffset(out var at))
            {
                _m.Sample($"event lobby {type}", (DateTimeOffset.UtcNow - at).TotalMilliseconds);
            }
        });
        lobby.Reconnecting += _ =>
        {
            Interlocked.Decrement(ref _shared.LobbyConnected);
            _m.Count("lobby reconnecting");
            return Task.CompletedTask;
        };
        lobby.Closed += ex =>
        {
            if (ex is not null)
            {
                _m.Error($"lobby closed: {ex.GetType().Name}");
            }

            return Task.CompletedTask;
        };

        var sw = Stopwatch.StartNew();
        try
        {
            await lobby.StartAsync(ct);
            _m.Sample("connect lobby hub", sw.Elapsed.TotalMilliseconds);
            _m.Count("lobby connected");
            Interlocked.Increment(ref _shared.LobbyConnected);
            _lobby = lobby;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _m.Count("lobby connect failed");
            _m.Error($"connect lobby: {Describe(ex)}");
            await lobby.DisposeAsync();
        }
    }

    private async Task Heartbeat()
    {
        if (_lobby is not { State: HubConnectionState.Connected } lobby)
        {
            return;
        }

        var sw = Stopwatch.StartNew();
        try
        {
            await lobby.InvokeAsync("Heartbeat");
            _m.Request("hub lobby.Heartbeat", sw.Elapsed.TotalMilliseconds, null);
        }
        catch (Exception ex)
        {
            _m.Request("hub lobby.Heartbeat", sw.Elapsed.TotalMilliseconds, ex.GetType().Name);
        }
    }

    // ------------------------------------------------------------------ computer match

    private async Task PlayMatch(CancellationToken ct)
    {
        var created = await Send(HttpMethod.Post, "/api/v1/matches/computer", "POST /matches/computer",
            new { difficulty = _o.Difficulty, scoreTarget = _o.ScoreTarget, auction = false }, auth: true, ct);
        if (created is not { } env)
        {
            await Task.Delay(TimeSpan.FromSeconds(5), ct);
            return;
        }

        var matchId = env.GetProperty("match").GetProperty("matchId").GetString()!;
        _m.Count("matches started");
        var play = new MatchPlay();
        var signal = new SemaphoreSlim(0);
        var conn = BuildHub("/hubs/match");
        conn.On<JsonElement>("GameEvent", e =>
        {
            var type = e.GetProperty("type").GetString() ?? "?";
            _m.Count("match events");
            if (e.TryGetProperty("serverTime", out var st) && st.TryGetDateTimeOffset(out var at))
            {
                _m.Sample("event match (any)", (DateTimeOffset.UtcNow - at).TotalMilliseconds);
            }

            if (type == "StateChanged")
            {
                play.Apply(e.GetProperty("payload"));
                signal.Release();
            }
        });

        var connected = false;
        Interlocked.Increment(ref _shared.InMatch);
        try
        {
            var sw = Stopwatch.StartNew();
            try
            {
                await conn.StartAsync(ct);
                _m.Sample("connect match hub", sw.Elapsed.TotalMilliseconds);
                var joined = await Invoke<JsonElement>(conn, "JoinMatch", ct, matchId);
                play.Apply(joined.GetProperty("match"));
                connected = true;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _m.Count("match hub connect failed");
                _m.Error($"connect match: {Describe(ex)}");
            }

            var lastRefresh = Stopwatch.StartNew();
            var deadline = Stopwatch.StartNew();
            while (!ct.IsCancellationRequested && !play.Finished && deadline.Elapsed < TimeSpan.FromMinutes(8))
            {
                await signal.WaitAsync(TimeSpan.FromMilliseconds(connected ? 1000 : 1500), ct);
                if (lastRefresh.Elapsed > TimeSpan.FromSeconds(connected ? 8 : 1.5))
                {
                    // The client's safety-net refresh (every 8 s while live; 1.5 s polling when the socket is down).
                    if (await Get($"/api/v1/matches/{matchId}", "GET /matches/{id}", ct) is { } fresh)
                    {
                        play.Apply(fresh.GetProperty("match"));
                    }

                    lastRefresh.Restart();
                }

                await Act(conn, connected, matchId, play, ct);
            }

            _m.Count(play.Finished ? "matches finished" : "matches unfinished");
            if (!play.Finished)
            {
                await Send(HttpMethod.Post, $"/api/v1/matches/{matchId}/leave", "POST /matches/{id}/leave", null, auth: true, CancellationToken.None);
            }
        }
        finally
        {
            Interlocked.Decrement(ref _shared.InMatch);
            try
            {
                await conn.DisposeAsync();
            }
            catch
            {
                // ignore
            }
        }

        // The result screen.
        await Task.Delay(TimeSpan.FromSeconds(2 + _rng.NextDouble() * 3), ct);
    }

    private async Task Act(HubConnection conn, bool hub, string matchId, MatchPlay play, CancellationToken ct)
    {
        var view = play.View;
        if (view.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        var phase = view.GetProperty("phase").GetString();
        var round = view.GetProperty("roundIndex").GetInt32();
        if (phase == "TargetSelection" && play.TargetDone != round && play.Tries < 4)
        {
            var targets = view.GetProperty("snapshot").GetProperty("targets").EnumerateArray()
                .Where(t => t.GetProperty("status").GetString() == "Reachable").Select(t => t.GetProperty("target").GetInt32()).ToList();
            if (targets.Count == 0)
            {
                return;
            }

            await Task.Delay(_rng.Next(300, 1500), ct);
            play.Tries++;
            var target = targets[_rng.Next(targets.Count)];
            if (await Action(conn, hub, "SelectTarget", $"/api/v1/rounds/{matchId}:{round}/target", new { target }, ct, matchId, round, target)
                && await Action(conn, hub, "LockSelections", $"/api/v1/rounds/{matchId}:{round}/lock", new { }, ct, matchId, round))
            {
                play.TargetDone = round;
                play.Tries = 0;
            }
        }
        else if (phase == "FingerSelection" && play.FingerDone != round && play.Tries < 4)
        {
            var fingers = view.GetProperty("snapshot").GetProperty("playerFingers");
            var legal = fingers.TryGetProperty(_me, out var mine) ? mine.GetProperty("legalValues").EnumerateArray().Select(v => v.GetInt32()).ToList() : new List<int> { 0, 1, 2, 3, 4, 5 };
            await Task.Delay(_rng.Next(300, 1500), ct);
            play.Tries++;
            var value = legal[_rng.Next(legal.Count)];
            if (await Action(conn, hub, "SelectFingerValue", $"/api/v1/rounds/{matchId}:{round}/finger", new { value }, ct, matchId, round, value)
                && await Action(conn, hub, "LockSelections", $"/api/v1/rounds/{matchId}:{round}/lock", new { }, ct, matchId, round))
            {
                play.FingerDone = round;
                play.Tries = 0;
            }
        }
        else if (phase is "TargetSelection" or "FingerSelection" or "Reveal" && play.Tries >= 4 && play.TriesRound != round)
        {
            play.Tries = 0;
            play.TriesRound = round;
        }
        else if (phase == "SlapDuel" && view.TryGetProperty("duel", out var duel) && duel.ValueKind == JsonValueKind.Object)
        {
            var duelId = duel.GetProperty("duelId").GetString()!;
            var mineDuel = duel.GetProperty("slapperId").GetString() == _me || duel.GetProperty("defenderId").GetString() == _me;
            if (!mineDuel || play.Pressed.Contains(duelId) || duel.GetProperty("status").GetString() != "Live")
            {
                return;
            }

            play.Pressed.Add(duelId);
            var startsAt = duel.GetProperty("startsAtMs").GetInt64();
            var window = duel.GetProperty("windowMs").GetInt32();
            var nowServer = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + play.OffsetMs;
            var pressAt = startsAt + _rng.Next(150, Math.Max(200, window - 250));
            var wait = pressAt - nowServer;
            if (wait > 0)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(Math.Min(wait, 10_000)), ct);
            }

            await Action(conn, hub, "PressGauge", $"/api/v1/matches/{matchId}/duel/press", new { duelId }, ct, matchId, duelId);
        }
    }

    /// <summary>Hub invocation when the socket is live (as the client does), REST mirror otherwise. True when the server accepted it.</summary>
    private async Task<bool> Action(HubConnection conn, bool hub, string method, string restPath, object body, CancellationToken ct, params object?[] args)
    {
        if (hub && conn.State == HubConnectionState.Connected)
        {
            var sw = Stopwatch.StartNew();
            try
            {
                var outcome = await conn.InvokeCoreAsync<JsonElement>(method, args.Append(null).ToArray(), ct);
                var ok = outcome.GetProperty("ok").GetBoolean();
                _m.Request($"hub match.{method}", sw.Elapsed.TotalMilliseconds, ok ? null : outcome.GetProperty("code").GetString() ?? "rejected");
                return ok;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _m.Request($"hub match.{method}", sw.Elapsed.TotalMilliseconds, ex.GetType().Name);
                return false;
            }
        }

        return await Send(HttpMethod.Post, restPath, $"POST {RestName(method)}", body, auth: true, ct) is not null;
    }

    private static string RestName(string method) => method switch
    {
        "SelectTarget" => "/rounds/{id}/target",
        "SelectFingerValue" => "/rounds/{id}/finger",
        "LockSelections" => "/rounds/{id}/lock",
        _ => "/matches/{id}/duel/press",
    };

    private async Task<T> Invoke<T>(HubConnection conn, string method, CancellationToken ct, params object?[] args)
    {
        var sw = Stopwatch.StartNew();
        try
        {
            var result = await conn.InvokeCoreAsync<T>(method, args, ct);
            _m.Request($"hub match.{method}", sw.Elapsed.TotalMilliseconds, null);
            return result;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _m.Request($"hub match.{method}", sw.Elapsed.TotalMilliseconds, ex.GetType().Name);
            throw;
        }
    }

    // ------------------------------------------------------------------ REST

    private Task<JsonElement?> Get(string path, string name, CancellationToken ct) => Send(HttpMethod.Get, path, name, null, auth: true, ct);

    private async Task<JsonElement?> Send(HttpMethod method, string path, string name, object? body, bool auth, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(method, new Uri(_o.BaseUri, path));
        if (auth)
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _token);
        }

        if (body is not null)
        {
            req.Content = new StringContent(JsonSerializer.Serialize(body, Json), Encoding.UTF8, "application/json");
        }

        var sw = Stopwatch.StartNew();
        try
        {
            using var res = await _http.SendAsync(req, HttpCompletionOption.ResponseContentRead, ct);
            var bytes = await res.Content.ReadAsByteArrayAsync(ct);
            var ms = sw.Elapsed.TotalMilliseconds;
            if (!res.IsSuccessStatusCode)
            {
                var code = $"{(int)res.StatusCode}";
                try
                {
                    using var doc = JsonDocument.Parse(bytes);
                    if (doc.RootElement.TryGetProperty("code", out var c))
                    {
                        code += $" {c.GetString()}";
                    }
                }
                catch (JsonException)
                {
                }

                _m.Request(name, ms, code);
                return null;
            }

            _m.Request(name, ms, null);
            _m.Count("rest bytes", bytes.Length);
            if (bytes.Length == 0)
            {
                return default(JsonElement);
            }

            using var json = JsonDocument.Parse(bytes);
            return json.RootElement.Clone();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _m.Request(name, sw.Elapsed.TotalMilliseconds, Describe(ex));
            return null;
        }
    }

    private static string Describe(Exception ex) => ex switch
    {
        HttpRequestException { StatusCode: { } s } => $"{(int)s}",
        HttpRequestException h when h.InnerException is { } inner => $"{nameof(HttpRequestException)}/{inner.GetType().Name}",
        TaskCanceledException => "timeout",
        _ => ex.GetType().Name,
    };

    private sealed class MatchPlay
    {
        private readonly object _gate = new();
        private JsonElement _view;
        private long _sequence = -1;

        public JsonElement View
        {
            get
            {
                lock (_gate)
                {
                    return _view;
                }
            }
        }

        public int TargetDone { get; set; } = -1;
        public int FingerDone { get; set; } = -1;
        public int Tries { get; set; }
        public int TriesRound { get; set; } = -1;
        public HashSet<string> Pressed { get; } = new();
        public long OffsetMs { get; private set; }
        public bool Finished { get; private set; }

        public void Apply(JsonElement view)
        {
            var seq = view.GetProperty("sequence").GetInt64();
            lock (_gate)
            {
                if (seq < _sequence)
                {
                    return;
                }

                _sequence = seq;
                _view = view.Clone();
                if (view.TryGetProperty("serverTime", out var st) && st.TryGetDateTimeOffset(out var at))
                {
                    OffsetMs = at.ToUnixTimeMilliseconds() - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                }

                var phase = view.GetProperty("phase").GetString();
                Finished = phase is "Completed" or "Abandoned";
            }
        }
    }
}

/// <summary>Counters shared by every virtual user (for the timeline).</summary>
public sealed class Shared
{
    public int Users;
    public int LobbyConnected;
    public int InMatch;
    public volatile bool WatchUnsupported;
}

/// <summary>SignalR disposes the handler it is given; this keeps the shared one alive.</summary>
public sealed class NonDisposingHandler(HttpMessageHandler inner) : DelegatingHandler(inner)
{
    protected override void Dispose(bool disposing)
    {
        // The inner handler is shared by every connection.
    }
}
