using System.Diagnostics;

namespace AfterRound1.Api.Infrastructure;

/// <summary>
/// Cheap process counters for capacity monitoring: hub connections, the match ticker's cost, CPU, memory and the thread pool.
/// Served by <c>/health?stats=true</c> when <c>Health:Stats</c> is on (off by default: it reveals load figures).
/// </summary>
public sealed class RuntimeStats
{
    private readonly object _cpuGate = new();
    private long _lobbyConnections;
    private long _matchConnections;
    private double _lastTickMs;
    private double _maxTickMs;
    private long _ticks;
    private DateTime _cpuAt = DateTime.UtcNow;
    private TimeSpan _cpuTotal = Process.GetCurrentProcess().TotalProcessorTime;
    private double _cpuPercent;

    public long LobbyConnections => Interlocked.Read(ref _lobbyConnections);
    public long MatchConnections => Interlocked.Read(ref _matchConnections);

    public void LobbyConnected() => Interlocked.Increment(ref _lobbyConnections);
    public void LobbyDisconnected() => Interlocked.Decrement(ref _lobbyConnections);
    public void MatchConnected() => Interlocked.Increment(ref _matchConnections);
    public void MatchDisconnected() => Interlocked.Decrement(ref _matchConnections);

    /// <summary>Records one pass of the match ticker over every live match.</summary>
    public void Tick(TimeSpan elapsed)
    {
        var ms = elapsed.TotalMilliseconds;
        Volatile.Write(ref _lastTickMs, ms);
        if (ms > Volatile.Read(ref _maxTickMs))
        {
            Volatile.Write(ref _maxTickMs, ms);
        }

        Interlocked.Increment(ref _ticks);
    }

    /// <summary>The figures since the previous call (CPU % is averaged over that interval; the worst tick resets).</summary>
    public object Snapshot(int liveMatches, int playersOnline, IReadOnlyDictionary<string, int> topicWatchers)
    {
        double cpu;
        lock (_cpuGate)
        {
            var now = DateTime.UtcNow;
            var total = Process.GetCurrentProcess().TotalProcessorTime;
            var seconds = (now - _cpuAt).TotalSeconds;
            if (seconds >= 0.5)
            {
                _cpuPercent = (total - _cpuTotal).TotalSeconds / seconds * 100;
                _cpuAt = now;
                _cpuTotal = total;
            }

            cpu = _cpuPercent;
        }

        ThreadPool.GetMinThreads(out var minWorkers, out _);
        var maxTick = Interlocked.Exchange(ref _maxTickMs, 0);
        using var process = Process.GetCurrentProcess();
        return new
        {
            cpuPercent = Math.Round(cpu, 1),
            cores = Environment.ProcessorCount,
            workingSetMb = process.WorkingSet64 / 1048576,
            gcHeapMb = GC.GetTotalMemory(false) / 1048576,
            gcCollections = new { gen0 = GC.CollectionCount(0), gen1 = GC.CollectionCount(1), gen2 = GC.CollectionCount(2) },
            threadPoolThreads = ThreadPool.ThreadCount,
            threadPoolMin = minWorkers,
            threadPoolQueue = ThreadPool.PendingWorkItemCount,
            hubConnections = LobbyConnections + MatchConnections,
            lobbyConnections = LobbyConnections,
            matchConnections = MatchConnections,
            playersOnline,
            liveMatches,
            tickMs = Math.Round(Volatile.Read(ref _lastTickMs), 1),
            tickMaxMs = Math.Round(maxTick, 1),
            ticks = Interlocked.Read(ref _ticks),
            topicWatchers,
        };
    }
}
