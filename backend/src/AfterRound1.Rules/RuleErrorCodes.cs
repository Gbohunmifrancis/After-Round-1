namespace AfterRound1.Rules;

/// <summary>Stable error codes surfaced to clients as problem-details and <c>ActionRejected</c> events.</summary>
public static class RuleErrorCodes
{
    public const string TargetNotFeasible = "TARGET_NOT_FEASIBLE";
    public const string TargetAlreadySelected = "TARGET_ALREADY_SELECTED";
    public const string TargetReserved = "TARGET_RESERVED";
    public const string TargetTemporarilyUnavailable = "TARGET_TEMPORARILY_UNAVAILABLE";
    public const string TargetOutOfRange = "TARGET_OUT_OF_RANGE";
    public const string FingerOutOfRange = "FINGER_OUT_OF_RANGE";
    public const string FingerValueRepeated = "FINGER_VALUE_REPEATED";
    public const string ZeroNotAllowed = "ZERO_NOT_ALLOWED";
    public const string PlayerNotInRound = "PLAYER_NOT_IN_ROUND";
    public const string InsufficientCredits = "INSUFFICIENT_CREDITS";
    public const string BidTooLow = "BID_TOO_LOW";
    public const string AuctionClosed = "AUCTION_CLOSED";
    public const string AuctionDisabled = "AUCTION_DISABLED";
    public const string StaleAction = "STALE_ACTION";
    public const string MatchNotActive = "MATCH_NOT_ACTIVE";
    public const string WrongPhase = "WRONG_PHASE";
    public const string AlreadyLocked = "ALREADY_LOCKED";
    public const string WebhookAlreadyProcessed = "WEBHOOK_ALREADY_PROCESSED";
}

public sealed record ValidationResult(bool IsValid, string? Code, string? Message)
{
    public static readonly ValidationResult Ok = new(true, null, null);
    public static ValidationResult Fail(string code, string message) => new(false, code, message);
}

public sealed class RulesViolationException : Exception
{
    public string Code { get; }

    public RulesViolationException(string code, string message) : base(message)
    {
        Code = code;
    }
}
