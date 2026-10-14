namespace AfterRound1.Api.Email;

/// <summary>
/// Outgoing email (section "Email"). Any SMTP provider works (Amazon SES SMTP, Resend, Postmark, Brevo, Gmail…). Plain env names are
/// also read: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM. Without an SMTP host, emails are still written to the outbox and
/// "delivered" to the log (development and tests); docker-compose.dev.yml runs Mailpit (SMTP :1025, inbox UI :8025) to see them.
/// </summary>
public sealed class EmailOptions
{
    public const string Section = "Email";

    public SmtpOptions Smtp { get; set; } = new();

    /// <summary>"After Round 1 &lt;no-reply@example.com&gt;". Also EMAIL_FROM.</summary>
    public string From { get; set; } = "After Round 1 <no-reply@afterround1.local>";

    /// <summary>Optional Reply-To.</summary>
    public string? ReplyTo { get; set; }

    /// <summary>The web app's origin, for links and hosted images (logo, icons). Falls back to WEB_ORIGIN, then the first CORS origin.</summary>
    public string? WebOrigin { get; set; }

    /// <summary>The API's public origin (one-click unsubscribe, uploaded images). Falls back to https://API_DOMAIN, else http://localhost:5080.</summary>
    public string? ApiOrigin { get; set; }

    /// <summary>Delivery attempts before an email is marked failed.</summary>
    public int MaxAttempts { get; set; } = 8;

    /// <summary>Retry backoff: first retry after this many seconds, doubling each time (with ±25% jitter), capped.</summary>
    public int RetryBaseSeconds { get; set; } = 30;
    public int RetryMaxSeconds { get; set; } = 3600;

    /// <summary>How often the worker looks for due emails (it is also woken right after an email is queued).</summary>
    public int PollSeconds { get; set; } = 5;

    /// <summary>Emails claimed per worker pass.</summary>
    public int BatchSize { get; set; } = 50;

    /// <summary>Sending rate cap (most providers limit per second; Amazon SES starts at 14/s, 1/s in its sandbox).</summary>
    public int MaxPerSecond { get; set; } = 10;

    /// <summary>Run the background sender (tests switch it off and drive it by hand).</summary>
    public bool WorkerEnabled { get; set; } = true;

    /// <summary>Sent and failed outbox rows are deleted after this many days.</summary>
    public int RetentionDays { get; set; } = 90;

    /// <summary>Resend's HTTPS API, used instead of SMTP when an API key is set (hosts that block outbound SMTP).</summary>
    public ResendOptions Resend { get; set; } = new();

    public bool SmtpConfigured => !string.IsNullOrWhiteSpace(Smtp.Host);

    public bool ResendConfigured => !string.IsNullOrWhiteSpace(Resend.ApiKey);
}

public sealed class ResendOptions
{
    /// <summary>Also RESEND_API_KEY. A key with "sending access" only is enough.</summary>
    public string? ApiKey { get; set; }
    public string BaseUrl { get; set; } = "https://api.resend.com";
    public int TimeoutSeconds { get; set; } = 30;
}

public sealed class SmtpOptions
{
    public string? Host { get; set; }

    /// <summary>587 (STARTTLS) by default; 465 means implicit TLS; 1025 is Mailpit (no TLS).</summary>
    public int Port { get; set; } = 587;
    public string? User { get; set; }
    public string? Password { get; set; }

    /// <summary>Upgrade the connection with STARTTLS (default true; set false for Mailpit). Port 465 always uses TLS.</summary>
    public bool UseStartTls { get; set; } = true;
    public int TimeoutSeconds { get; set; } = 30;
}

/// <summary>Email verification, one-time codes and sign-in backoff (section "Accounts").</summary>
public sealed class AccountOptions
{
    public const string Section = "Accounts";

    /// <summary>One-time codes (verification and password reset): lifetime and wrong tries before the code is invalidated.</summary>
    public int CodeMinutes { get; set; } = 15;
    public int CodeMaxAttempts { get; set; } = 5;

    /// <summary>Resend cooldown: the first resend waits this long, then doubling (30 s, 60 s, 120 s, …) up to the cap.</summary>
    public int ResendBaseSeconds { get; set; } = 30;
    public int ResendMaxSeconds { get; set; } = 900;

    /// <summary>Codes one network address may request per hour before the cooldown applies to it too (shared mobile addresses).</summary>
    public int ResendFreePerIp { get; set; } = 10;

    /// <summary>Counters reset after this long without a request.</summary>
    public int ResendWindowMinutes { get; set; } = 60;

    /// <summary>Unverified accounts can play but must verify before buying coins and premium usernames (and get no feature updates).</summary>
    public bool RequireVerifiedForPurchases { get; set; } = true;

    /// <summary>Forgot / reset password responses take at least this long, so a known and an unknown email look alike.</summary>
    public int MinResponseMs { get; set; } = 350;

    public LoginBackoffOptions LoginBackoff { get; set; } = new();
}

/// <summary>
/// Progressive sign-in delays (replace the old fixed lockout). Failures are counted per account (from any address) and per address +
/// account. After <see cref="FreeFailures"/> failures the next try must wait <see cref="BaseSeconds"/>, then twice as long after each
/// further failure (1 s, 2 s, 4 s, 8 s, …), capped at <see cref="MaxSeconds"/>. A success resets both counters; so do
/// <see cref="ResetAfterMinutes"/> without failures.
/// </summary>
public sealed class LoginBackoffOptions
{
    public bool Enabled { get; set; } = true;

    /// <summary>Failures from one address for one account before delays start.</summary>
    public int FreeFailures { get; set; } = 3;

    /// <summary>
    /// Failures for one account from all addresses before the account-wide delay starts. Higher than the per-address value, so someone
    /// guessing from one address is slowed first and cannot easily lock the real owner out from another address.
    /// </summary>
    public int AccountFreeFailures { get; set; } = 5;
    public double BaseSeconds { get; set; } = 1;
    public int MaxSeconds { get; set; } = 900;

    /// <summary>
    /// Cap on the account-wide delay. Anyone can type an email and a wrong password, so a long account-wide delay would let a stranger
    /// lock the owner out; the per-address delay (up to <see cref="MaxSeconds"/>) is what slows a guesser down.
    /// </summary>
    public int AccountMaxSeconds { get; set; } = 60;
    public int ResetAfterMinutes { get; set; } = 1440;
}
