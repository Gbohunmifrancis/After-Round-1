// After Round 1 load generator. See docs/scaling.md.
//
//   dotnet run -c Release --project tools/loadtest -- --url http://localhost:5099 --users 2500 --ramp 50 --duration 180 --play 30 \
//       --server-pid $(pgrep -f AfterRound1.Api.dll) --docker after-round-1-postgres-1,after-round-1-redis-1 --out results/2500.md
//
// The server must allow the guest-creation rate (Auth__PermitPerMinute) for the generator's IP.
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using AfterRound1.LoadTest;

var o = Options.Parse(args);
if (o is null)
{
    Console.WriteLine(Options.Usage);
    return 1;
}

ThreadPool.SetMinThreads(Math.Max(64, Environment.ProcessorCount * 16), Math.Max(64, Environment.ProcessorCount * 16));
var metrics = new Metrics();
var shared = new Shared();
var handler = new SocketsHttpHandler
{
    MaxConnectionsPerServer = o.MaxHttpConnections,
    PooledConnectionLifetime = TimeSpan.FromMinutes(5),
    AutomaticDecompression = DecompressionMethods.All,
    ConnectTimeout = TimeSpan.FromSeconds(15),
};
using var http = new HttpClient(handler, disposeHandler: false) { Timeout = TimeSpan.FromSeconds(30) };
var hubHandler = new SocketsHttpHandler { MaxConnectionsPerServer = 256, PooledConnectionLifetime = TimeSpan.FromMinutes(5) };

using var stop = new CancellationTokenSource();
Console.CancelKeyPress += (_, e) =>
{
    e.Cancel = true;
    stop.Cancel();
};

var sampler = new ServerSampler(o, http);
var timeline = new List<TimelineRow>();
var users = new List<Task>();
var started = DateTimeOffset.UtcNow;
Console.WriteLine($"[{o.Label}] {o.Users} users at {o.RampPerSecond}/s, {o.DurationSeconds}s steady, {o.PlayPercent}% playing, against {o.BaseUri}");

var sampling = Task.Run(async () =>
{
    var lastRequests = 0L;
    var lastAt = metrics.Clock.Elapsed.TotalSeconds;
    while (!stop.IsCancellationRequested)
    {
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(o.SampleSeconds), stop.Token);
        }
        catch (OperationCanceledException)
        {
            break;
        }

        var now = metrics.Clock.Elapsed.TotalSeconds;
        var req = metrics.Requests;
        var server = await sampler.SampleAsync();
        var row = new TimelineRow(Math.Round(now, 1), shared.Users, shared.LobbyConnected, shared.InMatch, (req - lastRequests) / Math.Max(0.001, now - lastAt),
            metrics.Failures, server.Cpu, server.RssMb, server.Extra);
        lock (timeline)
        {
            timeline.Add(row);
        }

        Console.WriteLine($"t={row.AtSeconds,6:0}s users={row.Users,5} lobby={row.LobbyConnected,5} inMatch={row.InMatch,5} rps={row.Rps,7:0.0} errors={row.ErrorsSoFar,6} " +
            $"cpu={(row.ServerCpuPercent is { } c ? $"{c:0}%" : "-")} rss={(row.ServerRssMb is { } r ? $"{r:0}MB" : "-")} {row.ServerExtra}");
        lastRequests = req;
        lastAt = now;
    }
});

// Ramp: start users in 100 ms slices at the requested rate.
var rampWatch = Stopwatch.StartNew();
for (var i = 0; i < o.Users && !stop.IsCancellationRequested; i++)
{
    var wait = TimeSpan.FromSeconds(i / o.RampPerSecond) - rampWatch.Elapsed;
    if (wait > TimeSpan.Zero)
    {
        try
        {
            await Task.Delay(wait, stop.Token);
        }
        catch (OperationCanceledException)
        {
            break;
        }
    }

    var vu = new VirtualUser(i, o, http, hubHandler, metrics, shared);
    users.Add(Task.Run(() => vu.RunAsync(stop.Token)));
}

var rampSeconds = rampWatch.Elapsed.TotalSeconds;
var steadyFrom = metrics.Clock.Elapsed.TotalSeconds;
Console.WriteLine($"Ramp done in {rampSeconds:0}s; steady state for {o.DurationSeconds}s");
try
{
    await Task.Delay(TimeSpan.FromSeconds(o.DurationSeconds), stop.Token);
}
catch (OperationCanceledException)
{
}

var steadyTo = metrics.Clock.Elapsed.TotalSeconds;
var requestsAtStop = metrics.Requests;
stop.Cancel();
await Task.WhenAny(Task.WhenAll(users), Task.Delay(TimeSpan.FromSeconds(30)));
await sampling;

var report = Report.Build(o, metrics, shared, timeline, started, rampSeconds, steadyFrom, steadyTo, requestsAtStop, sampler);
if (o.Out is { } outPath)
{
    Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outPath))!);
    await File.WriteAllTextAsync(outPath, report);
    Console.WriteLine($"Report written to {outPath}");
}
else
{
    Console.WriteLine(report);
}

return 0;

namespace AfterRound1.LoadTest
{
    public sealed class Options
    {
        public Uri BaseUri { get; private set; } = new("http://localhost:5099");
        public int Users { get; private set; } = 1000;
        public double RampPerSecond { get; private set; } = 50;
        public int DurationSeconds { get; private set; } = 120;
        public int PlayPercent { get; private set; } = 30;
        public double ThinkSeconds { get; private set; } = 10;
        public int ScoreTarget { get; private set; } = 3;
        public string Difficulty { get; private set; } = "Chill";
        public string Watch { get; private set; } = "auto";
        public int? ServerPid { get; private set; }
        public string[] Docker { get; private set; } = Array.Empty<string>();
        public string? Out { get; private set; }
        public string Label { get; private set; } = "run";
        public int SampleSeconds { get; private set; } = 5;
        public int MaxHttpConnections { get; private set; } = 512;
        public int Seed { get; private set; } = 42;

        public const string Usage = """
            ar1-loadtest [options]
              --url URL            API base URL (default http://localhost:5099)
              --users N            virtual users (default 1000)
              --ramp R             users started per second (default 50)
              --duration S         steady-state seconds after the ramp (default 120)
              --play P             % of users who play computer matches (default 30)
              --think S            mean think time between page views, seconds (default 10)
              --score-target N     computer match length, first to N (default 3)
              --difficulty D       Chill | Sharp | Oga (default Chill)
              --watch auto|off     join live topics on the lobby hub when the server has them (default auto)
              --server-pid PID     sample the API process CPU/RSS from /proc (same host)
              --docker a,b         also sample these containers with `docker stats`
              --label NAME         label for the report (e.g. before / after)
              --out FILE           write the markdown report here (default: stdout)
              --sample S           timeline interval, seconds (default 5)
              --http-connections N max pooled HTTP connections to the API (default 512)
            """;

        public static Options? Parse(string[] args)
        {
            var o = new Options();
            for (var i = 0; i < args.Length; i++)
            {
                string Next() => i + 1 < args.Length ? args[++i] : throw new ArgumentException($"{args[i]} needs a value");
                switch (args[i])
                {
                    case "--url": o.BaseUri = new Uri(Next()); break;
                    case "--users": o.Users = int.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "--ramp": o.RampPerSecond = Math.Max(0.1, double.Parse(Next(), CultureInfo.InvariantCulture)); break;
                    case "--duration": o.DurationSeconds = int.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "--play": o.PlayPercent = Math.Clamp(int.Parse(Next(), CultureInfo.InvariantCulture), 0, 100); break;
                    case "--think": o.ThinkSeconds = Math.Max(0.5, double.Parse(Next(), CultureInfo.InvariantCulture)); break;
                    case "--score-target": o.ScoreTarget = int.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "--difficulty": o.Difficulty = Next(); break;
                    case "--watch": o.Watch = Next(); break;
                    case "--server-pid": o.ServerPid = int.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "--docker": o.Docker = Next().Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries); break;
                    case "--label": o.Label = Next(); break;
                    case "--out": o.Out = Next(); break;
                    case "--sample": o.SampleSeconds = Math.Max(1, int.Parse(Next(), CultureInfo.InvariantCulture)); break;
                    case "--http-connections": o.MaxHttpConnections = int.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "--seed": o.Seed = int.Parse(Next(), CultureInfo.InvariantCulture); break;
                    case "-h" or "--help": return null;
                    default: throw new ArgumentException($"Unknown option {args[i]}");
                }
            }

            return o;
        }
    }

    /// <summary>The API's CPU and memory: from /proc when it runs on this host, plus /health stats and `docker stats` when available.</summary>
    public sealed class ServerSampler(Options o, HttpClient http)
    {
        private double _lastCpuSeconds = -1;
        private DateTime _lastAt;
        public List<(string Name, double Cpu, double MemMb)> DockerPeaks { get; } = new();

        public async Task<(double? Cpu, double? RssMb, string? Extra)> SampleAsync()
        {
            double? cpu = null, rss = null;
            var extra = new StringBuilder();
            if (o.ServerPid is { } pid && File.Exists($"/proc/{pid}/stat"))
            {
                try
                {
                    var stat = await File.ReadAllTextAsync($"/proc/{pid}/stat");
                    var fields = stat[(stat.LastIndexOf(')') + 2)..].Split(' ');
                    var ticks = long.Parse(fields[11], CultureInfo.InvariantCulture) + long.Parse(fields[12], CultureInfo.InvariantCulture);
                    var seconds = ticks / 100.0; // USER_HZ
                    var now = DateTime.UtcNow;
                    if (_lastCpuSeconds >= 0)
                    {
                        cpu = (seconds - _lastCpuSeconds) / (now - _lastAt).TotalSeconds * 100;
                    }

                    _lastCpuSeconds = seconds;
                    _lastAt = now;
                    var status = await File.ReadAllLinesAsync($"/proc/{pid}/status");
                    var line = status.FirstOrDefault(l => l.StartsWith("VmRSS:", StringComparison.Ordinal));
                    if (line is not null)
                    {
                        rss = long.Parse(line.Split(' ', StringSplitOptions.RemoveEmptyEntries)[1], CultureInfo.InvariantCulture) / 1024.0;
                    }
                }
                catch (Exception)
                {
                    // process gone
                }
            }

            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                using var res = await http.GetAsync(new Uri(o.BaseUri, "/health?stats=true"), cts.Token);
                var json = await res.Content.ReadFromJsonAsyncSafe(cts.Token);
                if (json is { } h && h.TryGetProperty("stats", out var s))
                {
                    string Val(string name) => s.TryGetProperty(name, out var v) ? v.ToString() : "?";
                    extra.Append($"conns={Val("hubConnections")} matches={Val("liveMatches")} tick={Val("tickMs")}ms gc={Val("gcHeapMb")}MB tp={Val("threadPoolThreads")}/{Val("threadPoolQueue")}");
                    if (cpu is null && s.TryGetProperty("cpuPercent", out var c) && c.TryGetDouble(out var cv))
                    {
                        cpu = cv;
                    }

                    if (rss is null && s.TryGetProperty("workingSetMb", out var w) && w.TryGetDouble(out var wv))
                    {
                        rss = wv;
                    }
                }
            }
            catch (Exception)
            {
                // /health unreachable or older server without stats
            }

            if (o.Docker.Length > 0)
            {
                try
                {
                    var psi = new ProcessStartInfo("docker", $"stats --no-stream --format \"{{{{.Name}}}};{{{{.CPUPerc}}}};{{{{.MemUsage}}}}\" {string.Join(' ', o.Docker)}")
                    {
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                    };
                    using var p = Process.Start(psi)!;
                    var text = await p.StandardOutput.ReadToEndAsync();
                    await p.WaitForExitAsync();
                    foreach (var l in text.Split('\n', StringSplitOptions.RemoveEmptyEntries))
                    {
                        var parts = l.Split(';');
                        if (parts.Length < 3)
                        {
                            continue;
                        }

                        var name = parts[0].Replace("after-round-1-", "").Replace("-1", "");
                        var c = double.TryParse(parts[1].TrimEnd('%'), NumberStyles.Float, CultureInfo.InvariantCulture, out var cv) ? cv : 0;
                        var mem = ParseMb(parts[2].Split('/')[0].Trim());
                        lock (DockerPeaks)
                        {
                            DockerPeaks.Add((name, c, mem));
                        }

                        extra.Append($" {name}={c:0}%/{mem:0}MB");
                    }
                }
                catch (Exception)
                {
                    // docker not available
                }
            }

            return (cpu, rss, extra.Length == 0 ? null : extra.ToString().Trim());
        }

        private static double ParseMb(string s)
        {
            var units = new[] { ("GiB", 1024.0), ("MiB", 1.0), ("KiB", 1 / 1024.0), ("B", 1 / 1048576.0) };
            foreach (var (u, f) in units)
            {
                if (s.EndsWith(u, StringComparison.Ordinal) && double.TryParse(s[..^u.Length], NumberStyles.Float, CultureInfo.InvariantCulture, out var v))
                {
                    return v * f;
                }
            }

            return 0;
        }
    }

    public static class HttpExtensions
    {
        public static async Task<JsonElement?> ReadFromJsonAsyncSafe(this HttpContent content, CancellationToken ct)
        {
            try
            {
                var bytes = await content.ReadAsByteArrayAsync(ct);
                using var doc = JsonDocument.Parse(bytes);
                return doc.RootElement.Clone();
            }
            catch (JsonException)
            {
                return null;
            }
        }
    }
}
