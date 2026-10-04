using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Economy;

public sealed record TargetPrice(int Target, long OpeningPrice, long MinIncrement, string ReasonCode, string DemandLabel, string Explanation, double Probability, string FormulaVersion);

/// <summary>
/// Explainable opening prices for the reservation auction. Inputs: player count, feasible target count, likelihood of the transformed total,
/// live demand (bid count) and safety caps. The formula version is stored on every auction so admin can audit historic prices.
/// </summary>
public sealed class PricingService
{
    private readonly AuctionOptions _options;

    public PricingService(IOptions<AuctionOptions> options)
    {
        _options = options.Value;
    }

    public TargetPrice Price(int target, double probability, int feasibleTargetCount, int activePlayers, int bidCount)
    {
        var uniform = feasibleTargetCount == 0 ? 1.0 : 1.0 / feasibleTargetCount;
        // Rarity > 1 means the total is less likely than a uniform pick; price scales with the square root so extremes stay affordable.
        var rarity = probability <= 0 ? 4.0 : Math.Clamp(uniform / probability, 0.25, 4.0);
        var demandMultiplier = 1.0 + 0.25 * Math.Min(bidCount, 4);
        var raw = _options.BasePrice * Math.Sqrt(rarity) * demandMultiplier;
        var opening = (long)Math.Round(raw / 10.0) * 10;
        opening = Math.Clamp(opening, _options.BasePrice, _options.MaxOpeningPrice);

        var (code, label, explanation) = (rarity, bidCount) switch
        {
            (_, >= 3) => ("HIGH_DEMAND", "High demand", "Several players want this number."),
            (_, >= 1) => ("POPULAR", "Popular", "Popular target this round."),
            ( > 1.5, _) => ("RARE_TOTAL", "Rare this round", $"Few hands can reach this total with {activePlayers} players."),
            ( < 0.75, _) => ("COMMON_TOTAL", "Likely total", "This total comes up often."),
            _ => ("LOW_DEMAND", "Low demand", "Nobody has bid on this number yet."),
        };

        return new TargetPrice(target, opening, _options.MinIncrement, code, label, explanation, probability, _options.FormulaVersion);
    }
}
