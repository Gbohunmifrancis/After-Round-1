using System.Text;
using System.Text.RegularExpressions;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;

namespace AfterRound1.Api.Content;

/// <summary>
/// Username rules. Usernames are unique (case-insensitive) and 3–20 characters of letters, digits, '_' or '.'.
/// System names can never be taken; game words and celebrity names are premium and must be bought.
/// Reserved names are matched on a skeleton that ignores case, separators and look-alike digits ("D4v_ido" → "david0" → "davido"),
/// and a registration is also refused when the reserved name is the whole of it plus a short decoration ("davido_ng", "realdavido").
/// </summary>
public static partial class UsernamePolicy
{
    public const long GamePrice = 5_000;
    public const long CelebrityPrice = 25_000;

    [GeneratedRegex("^[a-z0-9_.]{3,20}$")]
    private static partial Regex Format();

    public static string Clean(string username) => username.Trim().ToLowerInvariant();

    /// <summary>Lower-case, separators removed, common look-alike digits and symbols mapped to letters.</summary>
    public static string Normalize(string username)
    {
        var sb = new StringBuilder(username.Length);
        foreach (var ch in username.ToLowerInvariant())
        {
            var c = ch switch
            {
                '0' => 'o',
                '1' => 'i',
                '3' => 'e',
                '4' => 'a',
                '5' => 's',
                '7' => 't',
                '8' => 'b',
                '@' => 'a',
                '$' => 's',
                '!' => 'i',
                _ => ch,
            };
            if (char.IsLetterOrDigit(c))
            {
                sb.Append(c);
            }
        }

        return sb.ToString();
    }

    public static void ValidateFormat(string username)
    {
        if (!Format().IsMatch(Clean(username)))
        {
            throw new ApiException("INVALID_USERNAME", "Usernames are 3–20 characters: letters, numbers, _ or .", 400);
        }
    }

    private static readonly string[] Decorations = { "real", "the", "official", "its", "iam", "im", "ng", "naija", "tv", "hq", "x", "xx" };

    /// <summary>The reserved entry this username collides with, if any (exact skeleton, or the reserved name plus a short decoration).</summary>
    public static ReservedUsername? FindReserved(InMemoryStore store, string username)
    {
        var n = Normalize(username);
        if (store.ReservedUsernames.TryGetValue(n, out var exact))
        {
            return exact;
        }

        var stripped = n;
        foreach (var d in Decorations)
        {
            if (stripped.StartsWith(d, StringComparison.Ordinal) && stripped.Length > d.Length + 2)
            {
                stripped = stripped[d.Length..];
            }

            if (stripped.EndsWith(d, StringComparison.Ordinal) && stripped.Length > d.Length + 2)
            {
                stripped = stripped[..^d.Length];
            }
        }

        stripped = stripped.TrimEnd('0', '1', '2', '3', '4', '5', '6', '7', '8', '9');
        return stripped != n && stripped.Length >= 3 && store.ReservedUsernames.TryGetValue(stripped, out var near) && near.Class != UsernameClass.Game ? near : null;
    }

    /// <summary>The built-in reserved list (written to the database once, on first start; admins manage it from then on).</summary>
    public static IEnumerable<(string Key, ReservedUsername Entry)> SeedEntries()
    {
        foreach (var n in SystemNames)
        {
            yield return (Normalize(n), new ReservedUsername(n, UsernameClass.System, 0, false));
        }

        foreach (var n in GameNames)
        {
            yield return (Normalize(n), new ReservedUsername(n, UsernameClass.Game, GamePrice, true));
        }

        foreach (var n in CelebrityNames)
        {
            yield return (Normalize(n), new ReservedUsername(n, UsernameClass.Celebrity, CelebrityPrice, true));
        }
    }

    /// <summary>Words a display name may not pose as (staff, the game itself), compared on the look-alike skeleton without spaces.</summary>
    private static readonly string[] StaffWords = ["admin", "moderator", "support", "official", "afterround", "afterroundone", "staff", "helpdesk"];

    /// <summary>Vatar and its worlds: we are their guest, and nobody here may pass for them (their Developer Agreement, section 4).</summary>
    private static readonly string[] WorldNames = ["vatar", "lagoslife", "naijalife"];

    /// <summary>Whether a username or display name would pass for Vatar or one of its worlds ("The Vatar Team", "lagos_life_ng").</summary>
    public static bool PosesAsWorld(string name)
    {
        var skeleton = Normalize(name).Replace("avatar", ""); // an ordinary word
        return WorldNames.Any(w => skeleton.Contains(w, StringComparison.Ordinal));
    }

    /// <summary>
    /// A display name that would pass for the team ("Admin", "After Round 1 Support", "0fficial") or for Vatar: shown in invites and
    /// pushes, so players aren't allowed to take one. Admins get theirs from the server.
    /// </summary>
    public static bool IsStaffLike(string? displayName)
    {
        if (string.IsNullOrWhiteSpace(displayName))
        {
            return false;
        }

        var skeleton = Normalize(displayName).Replace(" ", "").Replace("_", "").Replace(".", "").Replace("-", "");
        return StaffWords.Any(w => skeleton.Contains(w, StringComparison.Ordinal)) || PosesAsWorld(displayName);
    }

    public static ApiException StaffLikeName() =>
        new("DISPLAY_NAME_RESERVED", "That name is reserved. Pick another.", 400);

    public static readonly string[] SystemNames =
    {
        "admin", "administrator", "root", "system", "support", "help", "helpdesk", "moderator", "mod", "staff", "official", "team",
        "afterround1", "afterroundone", "after_round_1", "afterround", "bachs", "bachsio", "payments", "billing", "security", "abuse",
        "noreply", "null", "undefined", "anonymous", "guest", "player", "bot", "computer", "server", "api", "test", "everyone",
    };

    /// <summary>Words that resonate with the game: premium.</summary>
    public static readonly string[] GameNames =
    {
        "otungbede", "oga", "ogaboss", "ogamadam", "champion", "champ", "slapking", "slapqueen", "slapmaster", "kingslap", "palmking", "palmqueen",
        "juju", "jujuman", "babalawo", "fingermaster", "fingerking", "numberking", "countking", "roundone", "afterround", "lastround",
        "naija", "naijaboy", "naijababe", "lagos", "lasgidi", "eko", "abuja", "wahala", "owambe", "danfo", "agbero", "baba", "mama", "oya", "gbas", "gbosa",
        "omo", "japa", "sabi", "sharp", "kpakpa", "ajebutter", "ajepako", "jollof", "suya", "puff", "chairman", "chief", "eze", "obi", "oba", "emir",
        "igwe", "olori", "ada", "kabiyesi", "sango", "ogun", "oshun", "durbar", "nsibidi", "adire", "akwete", "ankara", "benin", "nok", "sukur",
    };

    /// <summary>Top Nigerian and international names: premium. Admins can take any of them off sale.</summary>
    public static readonly string[] CelebrityNames =
    {
        // Nigerian music
        "davido", "wizkid", "burnaboy", "burna", "tiwasavage", "rema", "asake", "olamide", "tems", "ayrastarr", "fireboydml", "fireboy", "kizzdaniel",
        "yemialade", "simi", "adekunlegold", "phyno", "flavour", "2baba", "2face", "tuface", "dbanj", "donjazzy", "falz", "omahlay", "ckay", "joeboy",
        "patoranking", "teni", "zlatan", "portable", "seyivibez", "victony", "bnxn", "buju", "ruger", "shallipopi", "oduma", "kcee", "timaya", "psquare",
        "peterokoye", "paulokoye", "mrp", "rudeboy", "iyanya", "mohbad", "naira_marley", "nairamarley", "youngjonn", "spyro", "chike", "johnnydrille",
        // Nigerian screen, comedy and media
        "funkeakindele", "genevievennaji", "genevieve", "ramseynouah", "omotolajalade", "ritadominic", "nkemowoh", "osuofia", "patience_ozokwor",
        "mrmacaroni", "brodashaggi", "basketmouth", "aycomedian", "alibaba", "taaooma", "sabinus", "lasisi", "kieka", "mercyeke", "tobibakre", "toyinabraham",
        "ebuka", "denrele", "tolanibaj", "bbnaija",
        // Nigerian sport
        "jayjayokocha", "okocha", "kanu", "nwankwokanu", "victorosimhen", "osimhen", "ademolalookman", "lookman", "wilfredndidi", "alexiwobi",
        "chiomaajunwa", "tobiamusan", "asisatoshoala", "oshoala", "anthonyjoshua", "kamarunusman", "israeladesanya", "stylebender", "blessingokagbare",
        // Nigerian business and public life
        "dangote", "alikodangote", "otedola", "femiotedola", "tonyelumelu", "elumelu", "obafemiawolowo", "chimamanda", "wolesoyinka", "chinuaachebe",
        // International
        "messi", "leomessi", "ronaldo", "cristiano", "cr7", "neymar", "mbappe", "haaland", "salah", "drogba", "lebron", "lebronjames", "curry",
        "serenawilliams", "usainbolt", "beyonce", "rihanna", "drake", "taylorswift", "kanye", "kanyewest", "eminem", "jayz", "nickiminaj", "cardib",
        "arianagrande", "justinbieber", "selenagomez", "billieeilish", "theweeknd", "badbunny", "shakira", "adele", "edsheeran", "chrisbrown",
        "snoopdogg", "kendricklamar", "travisscott", "dualipa", "bts", "blackpink", "oprah", "elonmusk", "markzuckerberg", "billgates", "obama",
        "trevornoah", "kevinhart", "therock", "dwaynejohnson", "willsmith", "zendaya", "tomholland", "mrbeast", "ishowspeed", "kaicenat",
    };
}
