using System.Diagnostics;
using AfterRound1.Api.Infrastructure;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Realtime;

/// <summary>
/// Caps hub calls per connection (RateLimits:HubCallsPerSecond, a one-second window): a modified client can't flood the API process with
/// picks, presses, bids or topic changes. Real play is a few calls a second at most.
/// </summary>
public sealed class HubRateLimitFilter(IOptions<RateLimitOptions> options, AfterRound1.Api.Moderation.FraudService fraud) : IHubFilter
{
    private const string Key = "ar1:rate";

    public async ValueTask<object?> InvokeMethodAsync(HubInvocationContext ctx, Func<HubInvocationContext, ValueTask<object?>> next)
    {
        var limit = Math.Max(1, options.Value.HubCallsPerSecond);
        var items = ctx.Context.Items;
        var now = Stopwatch.GetTimestamp();
        lock (items)
        {
            var (start, count) = items.TryGetValue(Key, out var v) && v is (long s, int c) ? (s, c) : (now, 0);
            if (Stopwatch.GetElapsedTime(start, now) >= TimeSpan.FromSeconds(1))
            {
                (start, count) = (now, 0);
            }

            if (++count > limit)
            {
                items[Key] = (start, count);
                fraud.FlagThrottled(ctx.Context.UserIdentifier, AfterRound1.Api.Moderation.FraudService.RateLimited, "hub_flood", ctx.HubMethodName);
                throw new HubException("Too many actions. Slow down a little.");
            }

            items[Key] = (start, count);
        }

        return await next(ctx);
    }
}
