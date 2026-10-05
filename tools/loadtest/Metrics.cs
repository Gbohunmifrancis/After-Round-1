using System.Collections.Concurrent;
using System.Diagnostics;

namespace AfterRound1.LoadTest;

/// <summary>Latency samples per operation (REST endpoint, hub invocation, hub event delivery) and error counts, thread-safe.</summary>
public sealed class Metrics
{
    private readonly ConcurrentDictionary<string, Series> _series = new();
    private readonly ConcurrentDictionary<string, long> _errors = new();
    private readonly ConcurrentDictionary<string, long> _counters = new();
    private readonly ConcurrentDictionary<string, long> _eventBytes = new();
    private long _requests;
    private long _failures;

    public Stopwatch Clock { get; } = Stopwatch.StartNew();

    public long Requests => Interlocked.Read(ref _requests);
    public long Failures => Interlocked.Read(ref _failures);

    /// <summary>Records one REST call or hub invocation.</summary>
    public void Request(string name, double ms, string? error)
    {
        Interlocked.Increment(ref _requests);
        _series.GetOrAdd(name, _ => new Series()).Add(ms);
        if (error is not null)
        {
            Interlocked.Increment(ref _failures);
            _errors.AddOrUpdate($"{name} → {error}", 1, (_, n) => n + 1);
        }
    }

    /// <summary>Records a sample that is not a request (event delivery latency, connect time).</summary>
    public void Sample(string name, double ms) => _series.GetOrAdd(name, _ => new Series()).Add(ms);

    public void Error(string what) => _errors.AddOrUpdate(what, 1, (_, n) => n + 1);

    public void Count(string name, long by = 1) => _counters.AddOrUpdate(name, by, (_, n) => n + by);

    public void EventBytes(string type, long bytes) => _eventBytes.AddOrUpdate(type, bytes, (_, n) => n + bytes);

    public long Counter(string name) => _counters.GetValueOrDefault(name);

    public IReadOnlyDictionary<string, long> Counters => _counters;
    public IReadOnlyDictionary<string, long> Errors => _errors;
    public IReadOnlyDictionary<string, long> Bytes => _eventBytes;
    public IReadOnlyDictionary<string, Series> All => _series;

    public sealed class Series
    {
        private readonly List<double> _values = new();
        private readonly object _gate = new();

        public void Add(double ms)
        {
            lock (_gate)
            {
                _values.Add(ms);
            }
        }

        public (int Count, double P50, double P95, double P99, double Max, double Mean) Summary()
        {
            double[] v;
            lock (_gate)
            {
                v = _values.ToArray();
            }

            if (v.Length == 0)
            {
                return (0, 0, 0, 0, 0, 0);
            }

            Array.Sort(v);
            double P(double q) => v[Math.Min(v.Length - 1, (int)Math.Ceiling(q * v.Length) - 1)];
            return (v.Length, P(0.50), P(0.95), P(0.99), v[^1], v.Average());
        }
    }
}

/// <summary>One row of the timeline (every few seconds): load shape and, when reachable, the server's own numbers.</summary>
public sealed record TimelineRow(double AtSeconds, int Users, int LobbyConnected, int InMatch, double Rps, long ErrorsSoFar,
    double? ServerCpuPercent, double? ServerRssMb, string? ServerExtra);
