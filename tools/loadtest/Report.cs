using System.Globalization;
using System.Text;

namespace AfterRound1.LoadTest;

/// <summary>Markdown report: shape of the run, connections, request rate, latency per endpoint and hub method, event delivery, errors, server.</summary>
public static class Report
{
    public static string Build(Options o, Metrics m, Shared shared, List<TimelineRow> timeline, DateTimeOffset started, double rampSeconds,
        double steadyFrom, double steadyTo, long requestsAtStop, ServerSampler sampler)
    {
        var inv = CultureInfo.InvariantCulture;
        var sb = new StringBuilder();
        var steady = timeline.Where(r => r.AtSeconds >= steadyFrom + o.SampleSeconds && r.AtSeconds <= steadyTo).ToList();
        var steadyRequests = steady.Count > 0 ? steady.Average(r => r.Rps) : 0;
        sb.AppendLine(inv, $"# Load test: {o.Label}");
        sb.AppendLine();
        sb.AppendLine(inv, $"Started {started:yyyy-MM-dd HH:mm} UTC against `{o.BaseUri}`. {o.Users} users, ramp {o.RampPerSecond}/s ({rampSeconds:0} s), " +
            $"{o.DurationSeconds} s steady state, {o.PlayPercent}% playing computer matches (first to {o.ScoreTarget}, {o.Difficulty}), mean think time {o.ThinkSeconds} s, " +
            $"live topics: {(shared.WatchUnsupported ? "not supported by this server (all broadcasts go to everyone)" : o.Watch == "off" ? "off" : "joined per page")}.");
        sb.AppendLine();

        sb.AppendLine("## Summary");
        sb.AppendLine();
        sb.AppendLine("| | |");
        sb.AppendLine("| --- | --- |");
        sb.AppendLine(inv, $"| Guest sessions created | {m.All.GetValueOrDefault("POST /auth/guest")?.Summary().Count ?? 0} (failed: {m.Errors.Where(e => e.Key.StartsWith("POST /auth/guest", StringComparison.Ordinal)).Sum(e => e.Value)}) |");
        sb.AppendLine(inv, $"| Lobby hub connections established / failed | {m.Counter("lobby connected")} / {m.Counter("lobby connect failed")} |");
        sb.AppendLine(inv, $"| Peak concurrent lobby connections | {(timeline.Count == 0 ? 0 : timeline.Max(r => r.LobbyConnected))} |");
        sb.AppendLine(inv, $"| Peak users in a match | {(timeline.Count == 0 ? 0 : timeline.Max(r => r.InMatch))} |");
        sb.AppendLine(inv, $"| Matches started / finished / unfinished | {m.Counter("matches started")} / {m.Counter("matches finished")} / {m.Counter("matches unfinished")} |");
        sb.AppendLine(inv, $"| Match hub connect failures | {m.Counter("match hub connect failed")} |");
        sb.AppendLine(inv, $"| Requests (REST + hub invocations) | {requestsAtStop:N0}, steady-state {steadyRequests:0.0}/s |");
        sb.AppendLine(inv, $"| Errors (incl. rejected game actions) | {m.Failures:N0} |");
        sb.AppendLine(inv, $"| Match events received | {m.Counter("match events"):N0} |");
        var lobbyEvents = m.Counters.Where(c => c.Key.StartsWith("lobby event ", StringComparison.Ordinal)).ToList();
        var lobbyBytes = m.Bytes.Values.Sum();
        sb.AppendLine(inv, $"| Lobby broadcast events received (all users) | {lobbyEvents.Sum(c => c.Value):N0} ({lobbyBytes / 1048576.0:0.0} MB of JSON) |");
        var cpu = steady.Where(r => r.ServerCpuPercent is not null).Select(r => r.ServerCpuPercent!.Value).ToList();
        var rss = timeline.Where(r => r.ServerRssMb is not null).Select(r => r.ServerRssMb!.Value).ToList();
        if (cpu.Count > 0)
        {
            sb.AppendLine(inv, $"| API CPU in steady state (100% = 1 core) | mean {cpu.Average():0}%, max {cpu.Max():0}% |");
        }

        if (rss.Count > 0)
        {
            sb.AppendLine(inv, $"| API memory (RSS) | max {rss.Max():0} MB |");
        }

        foreach (var g in sampler.DockerPeaks.GroupBy(p => p.Name))
        {
            sb.AppendLine(inv, $"| {g.Key} container | CPU mean {g.Average(x => x.Cpu):0}% / max {g.Max(x => x.Cpu):0}%, memory max {g.Max(x => x.MemMb):0} MB |");
        }

        sb.AppendLine();
        sb.AppendLine("## Latency (ms)");
        sb.AppendLine();
        sb.AppendLine("| Operation | Count | p50 | p95 | p99 | max | errors |");
        sb.AppendLine("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
        foreach (var (name, series) in m.All.OrderBy(k => Order(k.Key)).ThenBy(k => k.Key, StringComparer.Ordinal))
        {
            var s = series.Summary();
            var errors = m.Errors.Where(e => e.Key.StartsWith(name + " → ", StringComparison.Ordinal)).Sum(e => e.Value);
            sb.AppendLine(inv, $"| {name} | {s.Count:N0} | {s.P50:0.0} | {s.P95:0.0} | {s.P99:0.0} | {s.Max:0} | {(name.StartsWith("event", StringComparison.Ordinal) || name.StartsWith("connect", StringComparison.Ordinal) ? "" : errors.ToString(inv))} |");
        }

        sb.AppendLine();
        sb.AppendLine("`event …` rows are delivery latency: client receive time minus the server's `serverTime` stamp (meaningful when the generator and the API share a clock, as here).");
        sb.AppendLine();

        if (lobbyEvents.Count > 0)
        {
            sb.AppendLine("## Lobby broadcasts received");
            sb.AppendLine();
            sb.AppendLine("| Type | Events | MB |");
            sb.AppendLine("| --- | ---: | ---: |");
            foreach (var (k, v) in lobbyEvents.OrderByDescending(c => c.Value))
            {
                var type = k["lobby event ".Length..];
                sb.AppendLine(inv, $"| {type} | {v:N0} | {m.Bytes.GetValueOrDefault(type) / 1048576.0:0.00} |");
            }

            sb.AppendLine();
        }

        sb.AppendLine("## Errors by code");
        sb.AppendLine();
        if (m.Errors.Count == 0)
        {
            sb.AppendLine("None.");
        }
        else
        {
            sb.AppendLine("| What | Count |");
            sb.AppendLine("| --- | ---: |");
            foreach (var (k, v) in m.Errors.OrderByDescending(e => e.Value).Take(40))
            {
                sb.AppendLine(inv, $"| {k.Replace("|", "/", StringComparison.Ordinal)} | {v:N0} |");
            }
        }

        sb.AppendLine();
        sb.AppendLine("## Timeline");
        sb.AppendLine();
        sb.AppendLine("| t (s) | users | lobby conns | in match | req/s | errors so far | API CPU % | API RSS MB | server |");
        sb.AppendLine("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
        var step = Math.Max(1, timeline.Count / 40);
        for (var i = 0; i < timeline.Count; i += step)
        {
            var r = timeline[i];
            sb.AppendLine(inv, $"| {r.AtSeconds:0} | {r.Users} | {r.LobbyConnected} | {r.InMatch} | {r.Rps:0.0} | {r.ErrorsSoFar} | {(r.ServerCpuPercent is { } c ? c.ToString("0", inv) : "")} | {(r.ServerRssMb is { } mb ? mb.ToString("0", inv) : "")} | {r.ServerExtra} |");
        }

        return sb.ToString();
    }

    private static int Order(string name) => name.StartsWith("POST /auth", StringComparison.Ordinal) ? 0
        : name.StartsWith("GET", StringComparison.Ordinal) || name.StartsWith("POST", StringComparison.Ordinal) ? 1
        : name.StartsWith("hub", StringComparison.Ordinal) ? 2
        : name.StartsWith("connect", StringComparison.Ordinal) ? 3 : 4;
}
