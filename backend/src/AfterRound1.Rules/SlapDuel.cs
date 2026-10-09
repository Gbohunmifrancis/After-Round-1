namespace AfterRound1.Rules;

/// <summary>
/// Slap duel tuning (docs/slap-duel/BUILD.md §4). The duel is a test of precision, not reflexes: the needle sweeps slowly enough to
/// follow with the eye, the gauge stays live for 4 s, and how hard a slap lands is exactly how close to the centre of the green it
/// stopped (<see cref="SlapDuelEngine.Accuracy"/>). The rating bands (Perfect ±3%, Great ±8%, Good ±16%) only name the result.
/// How fast the needle sweeps depends on the player's own hand (<see cref="HandNeedle"/>): better hands sweep slower.
/// <c>PeriodMs</c> is only the fallback for a side without a hand speed.
/// </summary>
public sealed record DuelConfig(
    int PeriodMs = 1100,
    int WindowMs = 4000,
    double PerfectBand = 0.03,
    double GreatBand = 0.08,
    double GoodBand = 0.16,
    double TieEpsilon = 0.01,
    int BaseCoins = 20,
    int PerDuelCap = 60,
    int DailyLossCap = 300,
    int ProtectedFloor = 50,
    double SlowNeedleFactor = 1.35,
    double PowerMultiplier = 1.5,
    int DailyBotWinCap = 300,
    int BotPurse = 10_000,
    int NeedleFastestMs = 650,
    int NeedleSlowestMs = 1500,
    long NeedleTopPrice = 25_000,
    double SpecialNeedleFactor = 1.15,
    int NeedleMaxMs = 1900,
    double SteadyBreathFactor = 1.10,
    double AutoSlapAccuracy = 0.2);

/// <summary>
/// Needle speed from what a hand costs: one sweep across the gauge takes <c>NeedleFastestMs</c> on a free hand, rising with the
/// square root of the price to <c>NeedleSlowestMs</c> at <c>NeedleTopPrice</c> coins. Special hands (with powers) are a further
/// <c>SpecialNeedleFactor</c> slower. Repricing a hand in the admin changes its speed.
/// </summary>
public static class HandNeedle
{
    public static int PeriodMs(long priceGameCoins, bool special, DuelConfig cfg)
    {
        var share = Math.Sqrt(Math.Clamp(priceGameCoins / (double)Math.Max(1, cfg.NeedleTopPrice), 0, 1));
        var period = cfg.NeedleFastestMs + (cfg.NeedleSlowestMs - cfg.NeedleFastestMs) * share;
        if (special)
        {
            period *= cfg.SpecialNeedleFactor;
        }

        return (int)Math.Round(Math.Min(period, cfg.NeedleMaxMs));
    }

    /// <summary>Plain-words label for the shop and the duel: Fast, Quick, Steady, Calm, Slow-mo.</summary>
    public static string Label(int periodMs) => periodMs switch
    {
        < 800 => "Fast",
        < 1000 => "Quick",
        < 1250 => "Steady",
        < 1500 => "Calm",
        _ => "Slow-mo",
    };
}

public enum PressRating
{
    Frozen,
    Weak,
    Good,
    Great,
    Perfect,
}

public sealed record PressScore(double? Position, double Accuracy, PressRating Rating);

public enum DuelOutcome
{
    NoSlap,
    Dodged,
    Glancing,
    Hit,
}

/// <summary>
/// One side of a duel. <paramref name="Powers"/> lists the powers still available to this player right now; <paramref name="PeriodMs"/>
/// is this player's needle speed from their hand (<see cref="HandNeedle"/>), or null for the config fallback.
/// </summary>
public sealed record DuelSide(string PlayerId, decimal Power, decimal Guard, IReadOnlyCollection<PowerKind> Powers, int? PeriodMs = null)
{
    public bool Has(PowerKind kind) => Powers.Contains(kind);
}

public sealed record DuelSpec(string DuelId, DuelSide Slapper, DuelSide Defender, long StartsAtMs, double ZoneCenter, DuelConfig Config)
{
    /// <summary>
    /// This side's sweep time: their hand's speed, slowed further by their own Slow Needle power (35%), or else by Steady Breath (10%).
    /// The two never stack: Slow Needle wins.
    /// </summary>
    public int PeriodFor(DuelSide side)
    {
        var basePeriod = side.PeriodMs ?? Config.PeriodMs;
        return NeedlePower(side) switch
        {
            PowerKind.SlowNeedle => (int)Math.Round(basePeriod * Config.SlowNeedleFactor),
            PowerKind.SteadyBreath => (int)Math.Round(basePeriod * Config.SteadyBreathFactor),
            _ => basePeriod,
        };
    }

    /// <summary>The needle power that applies to a side: Slow Needle, else Steady Breath, else none.</summary>
    public static PowerKind NeedlePower(DuelSide side) =>
        side.Has(PowerKind.SlowNeedle) ? PowerKind.SlowNeedle : side.Has(PowerKind.SteadyBreath) ? PowerKind.SteadyBreath : PowerKind.None;
}

/// <summary>Outcome of one duel. <c>RawCoins</c> is before caps; <c>CapMultiplier</c> raises the per-duel cap (Coin Leech).</summary>
public sealed record DuelResult(
    DuelOutcome Outcome,
    double Intensity,
    PressScore Slapper,
    PressScore Defender,
    double HandFactor,
    double RawCoins,
    double CapMultiplier,
    IReadOnlyList<(string PlayerId, PowerKind Power)> PowersUsed);

public sealed record DuelDebit(int Rounded, int Debit, string? LimitedBy);

/// <summary>
/// The slap duel after a lost match: the winner (slapper) and the loser (defender) each press once on a shared, sweeping
/// gauge; the better press decides whether the slap lands, glances or is dodged. Pure and deterministic, so the server
/// can recompute any press exactly. Coins move from the defender to the slapper.
/// </summary>
public static class SlapDuelEngine
{
    /// <summary>Triangle wave in [0, 1]: one sweep left→right per period.</summary>
    public static double GaugePosition(long tMs, long startsAtMs, int periodMs)
    {
        var elapsed = Math.Max(0, tMs - startsAtMs);
        var phase = elapsed / (double)periodMs % 2;
        return phase < 1 ? phase : 2 - phase;
    }

    public static double Accuracy(double position, double zoneCenter) =>
        Math.Clamp(1 - Math.Abs(position - zoneCenter) / Math.Max(zoneCenter, 1 - zoneCenter), 0, 1);

    public static PressRating Rate(double position, double zoneCenter, DuelConfig cfg)
    {
        var d = Math.Abs(position - zoneCenter);
        return d <= cfg.PerfectBand ? PressRating.Perfect : d <= cfg.GreatBand ? PressRating.Great : d <= cfg.GoodBand ? PressRating.Good : PressRating.Weak;
    }

    /// <summary>Uniform in [0.30, 0.70] from a seed, so neither player can learn one fixed spot.</summary>
    public static double ZoneCenter(Random rng) => 0.3 + rng.NextDouble() * 0.4;

    /// <summary>Scores one press (null = never pressed = Frozen). Presses outside the live window are Frozen.</summary>
    public static PressScore ScorePress(long? pressMs, DuelSpec spec, DuelSide side)
    {
        if (pressMs is not { } t || t < spec.StartsAtMs || t > spec.StartsAtMs + spec.Config.WindowMs)
        {
            return new PressScore(null, 0, PressRating.Frozen);
        }

        var position = GaugePosition(t, spec.StartsAtMs, spec.PeriodFor(side));
        return new PressScore(position, Accuracy(position, spec.ZoneCenter), Rate(position, spec.ZoneCenter, spec.Config));
    }

    public static DuelResult Resolve(DuelSpec spec, long? slapperPressMs, long? defenderPressMs)
    {
        var cfg = spec.Config;
        var used = new List<(string, PowerKind)>();
        // A slapper who never presses (or presses outside the window) still slaps: a weak one at the last moment, never "frozen".
        var s = ScorePress(slapperPressMs, spec, spec.Slapper);
        if (s.Accuracy == 0)
        {
            s = new PressScore(GaugePosition(spec.StartsAtMs + cfg.WindowMs, spec.StartsAtMs, spec.PeriodFor(spec.Slapper)), cfg.AutoSlapAccuracy, PressRating.Weak);
        }

        // Carried Away: the defender is looking elsewhere, so their press doesn't count and the slap can't be dodged.
        PressScore d;
        if (spec.Slapper.Has(PowerKind.CarriedAway))
        {
            used.Add((spec.Slapper.PlayerId, PowerKind.CarriedAway));
            d = new PressScore(null, 0, PressRating.Frozen);
        }
        else
        {
            d = ScorePress(defenderPressMs, spec, spec.Defender);
        }

        DuelOutcome outcome;
        double intensity;
        if (s.Accuracy == 0)
        {
            (outcome, intensity) = (DuelOutcome.NoSlap, 0);
        }
        else if (d.Accuracy > s.Accuracy + cfg.TieEpsilon)
        {
            (outcome, intensity) = (DuelOutcome.Dodged, 0);
        }
        else if (Math.Abs(s.Accuracy - d.Accuracy) <= cfg.TieEpsilon)
        {
            (outcome, intensity) = (DuelOutcome.Glancing, s.Accuracy * 0.5);
        }
        else
        {
            (outcome, intensity) = (DuelOutcome.Hit, s.Accuracy);
        }

        var landed = outcome is DuelOutcome.Hit or DuelOutcome.Glancing;
        if (landed && spec.Defender.Has(PowerKind.IronPalm))
        {
            used.Add((spec.Defender.PlayerId, PowerKind.IronPalm));
            (outcome, intensity, landed) = (DuelOutcome.Dodged, 0, false);
        }

        if (landed && spec.Slapper.Has(PowerKind.DoubleSlap))
        {
            used.Add((spec.Slapper.PlayerId, PowerKind.DoubleSlap));
            intensity = Math.Min(1, intensity * cfg.PowerMultiplier);
        }

        var factor = (double)(spec.Slapper.Power / spec.Defender.Guard);
        var raw = cfg.BaseCoins * intensity * factor;
        var capMultiplier = 1.0;
        if (landed && spec.Slapper.Has(PowerKind.CoinLeech))
        {
            used.Add((spec.Slapper.PlayerId, PowerKind.CoinLeech));
            raw *= cfg.PowerMultiplier;
            capMultiplier = cfg.PowerMultiplier;
        }

        foreach (var side in new[] { spec.Slapper, spec.Defender })
        {
            if (DuelSpec.NeedlePower(side) is var needle and not PowerKind.None)
            {
                used.Add((side.PlayerId, needle));
            }
        }

        return new DuelResult(outcome, intensity, s, d, factor, raw, capMultiplier, used);
    }

    /// <summary>
    /// Coins the defender pays: <c>min(round(raw), perDuelCap × capMultiplier, dailyLossCap − lostToday, balance − protectedFloor)</c>, never below 0.
    /// </summary>
    public static DuelDebit ApplyCaps(double raw, double capMultiplier, long lostToday, long balance, DuelConfig cfg)
    {
        var rounded = (int)Math.Round(raw, MidpointRounding.AwayFromZero);
        var perDuel = (int)Math.Round(cfg.PerDuelCap * capMultiplier);
        var daily = (int)Math.Clamp(cfg.DailyLossCap - lostToday, 0L, int.MaxValue);
        var floor = (int)Math.Clamp(balance - cfg.ProtectedFloor, 0L, int.MaxValue);
        var debit = Math.Max(0, Math.Min(Math.Min(rounded, perDuel), Math.Min(daily, floor)));
        string? limitedBy = null;
        if (debit < rounded)
        {
            limitedBy = debit == perDuel ? "perDuelCap" : debit == daily ? "dailyLossCap" : "protectedFloor";
        }

        return new DuelDebit(rounded, debit, limitedBy);
    }

    /// <summary>
    /// Press time (absolute ms) whose gauge position gives <paramref name="accuracy"/>, at the first crossing after
    /// <paramref name="notBefore"/>. Used by bots, which go through the same press path as people. Null if the window runs out.
    /// </summary>
    public static long? PressTimeForAccuracy(DuelSpec spec, DuelSide side, double accuracy, long notBefore, Random rng)
    {
        var a = Math.Clamp(accuracy, 0, 1);
        var span = Math.Max(spec.ZoneCenter, 1 - spec.ZoneCenter);
        var dist = (1 - a) * span;
        var positions = new[] { spec.ZoneCenter - dist, spec.ZoneCenter + dist }.Where(p => p is >= 0 and <= 1).ToList();
        if (positions.Count == 0)
        {
            positions.Add(spec.ZoneCenter < 0.5 ? 1 : 0);
        }

        if (rng.NextDouble() < 0.5)
        {
            positions.Reverse();
        }

        var period = spec.PeriodFor(side);
        var sweeps = (int)Math.Ceiling(spec.Config.WindowMs / (double)period) + 1;
        for (var sweep = 0; sweep < sweeps; sweep++)
        {
            foreach (var p in positions)
            {
                var local = sweep % 2 == 0 ? p * period : (1 - p) * period;
                var t = spec.StartsAtMs + (long)Math.Round(sweep * (double)period + local);
                if (t >= notBefore && t <= spec.StartsAtMs + spec.Config.WindowMs)
                {
                    return t;
                }
            }
        }

        return null;
    }

    /// <summary>
    /// A bot's press, timed like a person's: it aims for the middle of the green and misses by a timing wobble whose size is its
    /// skill (σ = 12 ms + 90 ms × (1 − <paramref name="skill"/>); a sharp bot wobbles ~30 ms, a chill one ~60 ms). The same wobble
    /// costs far more on a fast needle, so a cheap hand is as hard for a bot as for a person.
    /// </summary>
    public static long? BotPressTime(DuelSpec spec, DuelSide side, double skill, long notBefore, Random rng)
    {
        if (PressTimeForAccuracy(spec, side, 1, notBefore, rng) is not { } aim)
        {
            return null;
        }

        var sigma = 12 + 90 * (1 - Math.Clamp(skill, 0, 1));
        var u1 = 1.0 - rng.NextDouble();
        var u2 = rng.NextDouble();
        var wobble = Math.Sqrt(-2 * Math.Log(u1)) * Math.Cos(2 * Math.PI * u2) * sigma;
        return Math.Clamp(aim + (long)Math.Round(wobble), notBefore, spec.StartsAtMs + spec.Config.WindowMs);
    }
}
