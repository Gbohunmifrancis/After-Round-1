namespace AfterRound1.Api.Email;

/// <summary>
/// The default copy of every branded email. Admins edit subject, preview text, heading, body and button label in the dashboard (stored
/// in <c>email_templates</c>; a blank field falls back to the default here). Copy is a small markdown: blank line = new paragraph,
/// "- " bullets, "## " sub-heading, **bold**, [link](url), and placeholders such as {name}. A line that is just {code} places the code
/// box there (otherwise it goes after the body).
/// </summary>
public static class EmailTemplates
{
    public const string Welcome = "welcome";
    public const string VerifyEmail = "verify_email";
    public const string PasswordReset = "password_reset";
    public const string PasswordChanged = "password_changed";
    public const string AccountSuspended = "account_suspended";
    public const string AccountReinstated = "account_reinstated";
    public const string NewDevice = "new_device";
    public const string FeatureUpdate = "feature_update";

    public const string Transactional = "transactional";
    public const string Marketing = "marketing";

    public sealed record Template(
        string Key,
        string Name,
        string Description,
        string Category,
        string Subject,
        string Preheader,
        string Heading,
        string Body,
        string? ButtonLabel,
        /// <summary>Placeholder whose value is the button's link (e.g. "appUrl"); null = no button.</summary>
        string? ButtonUrlVar,
        bool HasCode,
        IReadOnlyList<string> Placeholders,
        IReadOnlyDictionary<string, string> Sample);

    private static readonly Dictionary<string, string> Common = new()
    {
        ["name"] = "Tolu",
        ["email"] = "tolu@example.com",
        ["appUrl"] = "https://afterround1.com",
        ["resetUrl"] = "https://afterround1.com/reset-password",
    };

    private static Dictionary<string, string> Sample(params (string Key, string Value)[] extra)
    {
        var d = new Dictionary<string, string>(Common);
        foreach (var (k, v) in extra)
        {
            d[k] = v;
        }

        return d;
    }

    public static readonly IReadOnlyList<Template> All = new[]
    {
        new Template(Welcome, "Welcome (with verification code)",
            "Sent once at sign-up (and when a guest signs up). It carries the email verification code, so new players get one email, not two.",
            Transactional,
            "Welcome to After Round 1, {name}! Your code: {code}",
            "Your seat at the table is ready. Here's your verification code.",
            "You're in, {name}!",
            "Your seat at the table is ready. Same games, **bigger vibes**.\n\nEnter this code in the app to verify your email. It unlocks coin packs, premium usernames and news about new features.\n\n{code}\n\nYou start with **300 Game Coins**. Call your number, lay your fingers, and slap your way up the leaderboard.",
            "Open the game", "appUrl", true,
            new[] { "name", "email", "code", "minutes", "appUrl" },
            Sample(("code", "482913"), ("minutes", "15"))),

        new Template(VerifyEmail, "Verify email (code)",
            "A fresh verification code, when a player asks for one from the app.",
            Transactional,
            "{code} is your After Round 1 code",
            "Use it to verify your email. It expires in {minutes} minutes.",
            "Verify your email",
            "Hi {name}, enter this code in the app to verify **{email}**:\n\n{code}\n\nDidn't ask for it? You can ignore this email.",
            null, null, true,
            new[] { "name", "email", "code", "minutes" },
            Sample(("code", "730215"), ("minutes", "15"))),

        new Template(PasswordReset, "Password reset (code)",
            "Sent when someone asks to reset the password of an existing account. Unknown emails get nothing (and the app says the same thing either way).",
            Transactional,
            "Reset your After Round 1 password",
            "Your reset code expires in {minutes} minutes.",
            "Reset your password",
            "Hi {name}, someone (hopefully you) asked to reset the password for **{email}**. Enter this code on the reset page:\n\n{code}\n\nNot you? Ignore this email: your password stays the same.",
            "Reset password", "resetUrl", true,
            new[] { "name", "email", "code", "minutes", "resetUrl" },
            Sample(("code", "915604"), ("minutes", "15"))),

        new Template(PasswordChanged, "Password changed",
            "Confirms a password change and that every other session was signed out.",
            Transactional,
            "Your After Round 1 password was changed",
            "All your other sessions were signed out.",
            "Password changed",
            "Hi {name}, the password for **{email}** was changed on {when}. Every other device was signed out.\n\nNot you? Reset your password right away and reply to this email so we can help.",
            "Reset password", "resetUrl", false,
            new[] { "name", "email", "when", "resetUrl" },
            Sample(("when", "Mon 5 Oct 2026, 14:20 UTC"))),

        new Template(AccountSuspended, "Account suspended",
            "Sent when an admin suspends an account (the reason and end date come from the Moderation tab).",
            Transactional,
            "Your After Round 1 account is suspended",
            "You can't sign in {until}.",
            "Account suspended",
            "Hi {name}, your After Round 1 account has been suspended **{until}**.\n\n**Reason:** {reason}\n\nWhile it is suspended you can't sign in or play. If you think this is a mistake, reply to this email and tell us what happened.",
            null, null, false,
            new[] { "name", "email", "until", "reason" },
            Sample(("until", "until Mon 12 Oct 2026, 14:00 UTC"), ("reason", "Using several accounts to farm slap-duel coins."))),

        new Template(AccountReinstated, "Account reinstated",
            "Sent when a suspension is lifted by an admin or ends on its date.",
            Transactional,
            "Welcome back to After Round 1, {name}",
            "Your account is active again.",
            "Welcome back, {name}!",
            "Your account is active again: sign in and take your seat. Play fair and keep the vibes good.",
            "Play now", "appUrl", false,
            new[] { "name", "email", "appUrl" },
            Sample()),

        new Template(NewDevice, "New device sign-in",
            "Sent when an account signs in from a device it has never used before.",
            Transactional,
            "New sign-in to your After Round 1 account",
            "Was this you? {device}, {when}.",
            "New sign-in",
            "Hi {name}, your account just signed in on a new device:\n\n- **Device:** {device}\n- **Network:** {ip}\n- **When:** {when}\n\nIf this was you, there's nothing to do. If not, reset your password now: that signs out every device.",
            "Reset password", "resetUrl", false,
            new[] { "name", "email", "device", "ip", "when", "resetUrl" },
            Sample(("device", "Chrome on Android"), ("ip", "102.89.34.0/24"), ("when", "Mon 5 Oct 2026, 14:20 UTC"))),

        new Template(FeatureUpdate, "Feature update (layout)",
            "The frame around every feature update you compose in the Emails tab: the subject and preview patterns. The title, body, image and button come from the composer.",
            Marketing,
            "{title}",
            "New at After Round 1: {title}",
            "{title}",
            "{body}",
            "{buttonLabel}", "buttonUrl", false,
            new[] { "name", "title", "body", "buttonLabel", "buttonUrl" },
            Sample(("title", "Story Mode chapter 2 is here"), ("body", "The gods are back, and they brought friends.\n\n- **5 new levels** to climb\n- A new herald: *Oya of the Storm*\n- Clan board rewards every Sunday"), ("buttonLabel", "Play chapter 2"), ("buttonUrl", "https://afterround1.com/story"))),
    };

    private static readonly Dictionary<string, Template> ByKey = All.ToDictionary(t => t.Key);

    public static Template? Find(string key) => ByKey.GetValueOrDefault(key);

    public static Template Get(string key) => ByKey.TryGetValue(key, out var t) ? t : throw new InvalidOperationException($"Unknown email template '{key}'.");
}
