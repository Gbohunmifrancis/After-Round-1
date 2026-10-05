using System.Security.Cryptography;
using System.Text.RegularExpressions;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Auth;

/// <summary>
/// Guest play. A guest is a real player row (role <c>guest</c>, no email, username or password) that plays everything — computer matches,
/// quick match, rooms, challenges, story mode, slap duels, the daily chest — but needs an account for anything that buys or claims
/// something: coins (payments), shop items, premium usernames and username changes, auction bids, and the admin dashboard. Those answer
/// 403 <c>ACCOUNT_REQUIRED</c> with a "Sign up to …" message. Signing up from a guest session upgrades the same player (AccountService).
/// Guests stay off the public leaderboards and are removed after <c>Auth:GuestRetentionDays</c> of inactivity (GuestSweeper).
/// </summary>
public static partial class GuestPolicy
{
    public const string AccountRequiredCode = "ACCOUNT_REQUIRED";

    [GeneratedRegex(@"^Guest \d{4}$")]
    private static partial Regex GeneratedName();

    /// <summary>"Guest 4821".</summary>
    public static string NewName() => $"Guest {RandomNumberGenerator.GetInt32(1000, 10000)}";

    public static bool IsGeneratedName(string? name) => name is not null && GeneratedName().IsMatch(name);

    public static ApiException AccountRequired(string toDoWhat) => new(AccountRequiredCode, $"Sign up to {toDoWhat}. Your coins and progress come with you.", 403);

    /// <summary>Throws 403 ACCOUNT_REQUIRED for a guest. <paramref name="toDoWhat"/> completes "Sign up to …".</summary>
    public static Player RequireAccount(this Player player, string toDoWhat) => player.IsGuest ? throw AccountRequired(toDoWhat) : player;
}
