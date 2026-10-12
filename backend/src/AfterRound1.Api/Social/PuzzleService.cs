using System.Security.Cryptography;
using System.Text;
using AfterRound1.Api.Content;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;

namespace AfterRound1.Api.Social;

/// <summary>One hidden cowrie: the page it hides on, where on that page (fractions of the width/height), and once found, its digit.</summary>
public sealed record PuzzleClueView(int Index, string Page, double X, double Y, bool Found, int? Digit, string Hint);

public sealed record PuzzleView(string Day, IReadOnlyList<PuzzleClueView> Clues, string Riddle, bool RiddleSolved, bool CodeSolved, int CodeLength,
    string? PrizeItemId, string? PrizeName, string? PrizeArt, long CoinsPerCowrie, long RiddleCoins, long CodeCoins, DateTimeOffset NextDayAt);

public sealed record PuzzleClaim(bool Ok, string Message, long Coins, CatalogItemView? Item, PuzzleView Puzzle);

/// <summary>
/// The daily hidden-clue hunt. Every day (Calendar:TimeZone) four cowries hide on four different pages of the app, each carrying one
/// digit; found in order they spell the day's code. There is also a riddle. Cowries and the riddle pay a few Game Coins; the code pays
/// more and, some days, a mid-tier prize (a Common or Rare hand, outfit, room or chant the player doesn't own yet): nice to find, never
/// the Legendary and Mythic items people pay for. Accounts only (guests sign up first). Everything about a day comes from a keyed hash of
/// the date, so it's the same for everybody and can't be guessed ahead.
/// </summary>
public sealed class PuzzleService
{
    public const long CoinsPerCowrie = 10;
    public const long RiddleCoins = 30;
    public const long CodeCoins = 60;
    public const int CodeLength = 4;
    private const int MaxWrongTries = 8;

    /// <summary>Pages a cowrie can hide on (the app's routes: home, shop, players, leaderboard, story, profile).</summary>
    public static readonly string[] Pages = ["home", "shop", "players", "leaderboard", "story", "profile"];

    private static readonly (string Q, string[] A)[] Riddles =
    [
        ("I have a head and a tail but no body. Market women count me all day.", ["coin", "a coin", "kobo", "naira"]),
        ("The more you take, the more you leave behind on the dusty road.", ["footsteps", "footstep", "steps", "footprints"]),
        ("I run round the compound but never move. I keep the goats in and the thieves out.", ["fence", "a fence", "wall"]),
        ("I am full of holes but I still hold water from the well.", ["sponge", "a sponge"]),
        ("What gets wetter the more it dries, after you bath?", ["towel", "a towel"]),
        ("I have hands but cannot lay a single finger. I tell you when break time is over.", ["clock", "a clock", "watch"]),
        ("What has many teeth but cannot chew even soft dodo?", ["comb", "a comb"]),
        ("I go up when the rain comes down, and I close when the sun comes out.", ["umbrella", "an umbrella"]),
        ("I have a neck but no head, and I wear a cap. Mama keeps palm oil inside me.", ["bottle", "a bottle"]),
        ("The poor have me, the rich need me, and if you eat me you will die.", ["nothing"]),
        ("What can you catch but never throw, especially in harmattan?", ["cold", "a cold", "catarrh"]),
        ("I have keys but open no door. Your teacher types the exam on me.", ["keyboard", "a keyboard", "typewriter"]),
        ("Everyone at the party has one, but nobody can lose it: they all share their own name with it.", ["shadow", "a shadow"]),
        ("Five brothers live in one house; when they all go out together you get five points.", ["fingers", "hand", "a hand", "five fingers"]),
        ("I fly without wings and I cry without eyes. Farmers dance when I come.", ["cloud", "a cloud", "rain"]),
        ("The danfo conductor says it, the bus never moves without it. What is always ahead of you on the road?", ["future", "the future", "tomorrow"]),
        ("What has an eye but cannot see? Mama uses it to mend your school uniform.", ["needle", "a needle"]),
        ("I am taken from a mine and shut up in a wooden case. Every pupil uses me but I never go back.", ["pencil lead", "lead", "pencil", "graphite"]),
    ];

    private readonly Db _db;
    private readonly InMemoryStore _store;
    private readonly GameCalendar _calendar;
    private readonly EconomyService _economy;
    private readonly ShopService _shop;
    private readonly NoticeService _notices;
    private readonly ISystemClock _clock;
    private readonly byte[] _key;

    private readonly AfterRound1.Api.Economy.MissionService? _missions;

    public PuzzleService(Db db, InMemoryStore store, GameCalendar calendar, EconomyService economy, ShopService shop, NoticeService notices, ISystemClock clock, Microsoft.Extensions.Options.IOptions<AuthOptions> auth, AfterRound1.Api.Economy.MissionService? missions = null)
    {
        _missions = missions;
        _db = db;
        _store = store;
        _calendar = calendar;
        _economy = economy;
        _shop = shop;
        _notices = notices;
        _clock = clock;
        // Keyed per deployment, so the day's code can't be worked out from the date (derived from the token signing secret).
        _key = SHA256.HashData(Encoding.UTF8.GetBytes("puzzle:" + auth.Value.Secret));
    }

    private sealed record Day(DateOnly Date, IReadOnlyList<(string Page, double X, double Y, int Digit, string Hint)> Clues, int RiddleIndex, bool ItemDay);

    private Day Plan(DateOnly date)
    {
        var bytes = HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes(date.ToString("yyyy-MM-dd")));
        var rng = new Random(BitConverter.ToInt32(bytes, 0));
        var pages = Pages.OrderBy(_ => rng.Next()).Take(CodeLength).ToList();
        var clues = pages.Select((page, i) => (page, Math.Round(0.12 + rng.NextDouble() * 0.76, 3), Math.Round(0.22 + rng.NextDouble() * 0.6, 3), rng.Next(10), HintFor(page))).ToList();
        return new Day(date, clues, rng.Next(Riddles.Length), rng.Next(4) == 0);
    }

    private static string HintFor(string page) => page switch
    {
        "home" => "Somewhere near the Play button, a cowrie is resting.",
        "shop" => "The market always hides one treasure between the stalls.",
        "players" => "Look among the people. Someone dropped a cowrie.",
        "leaderboard" => "Champions don't notice what rolls under their feet.",
        "story" => "The gods left something on the road to the Council.",
        _ => "Even your own profile hides a secret today.",
    };

    private PuzzleDayRow? Row(string playerId, DateOnly day) =>
        _db.Read(ctx => ctx.PuzzleDays.AsNoTracking().FirstOrDefault(x => x.PlayerId == playerId && x.Day == day));

    public PuzzleView View(Player p) => View(p, Plan(_calendar.Today), Row(p.Id, _calendar.Today));

    private PuzzleView View(Player p, Day day, PuzzleDayRow? row)
    {
        var found = row?.Found ?? 0;
        var clues = day.Clues.Select((c, i) => new PuzzleClueView(i, c.Page, c.X, c.Y, (found & (1 << i)) != 0, (found & (1 << i)) != 0 ? c.Digit : null, c.Hint)).ToList();
        var prize = row?.PrizeItemId is { } id ? _store.Catalog.GetValueOrDefault(id) : null;
        return new PuzzleView(day.Date.ToString("yyyy-MM-dd"), clues, Riddles[day.RiddleIndex].Q, row?.RiddleSolved ?? false, row?.CodeSolved ?? false, CodeLength,
            prize?.Id, prize?.Name, prize?.AssetUrl, CoinsPerCowrie, RiddleCoins, CodeCoins, _calendar.StartOf(day.Date.AddDays(1)));
    }

    private static void RequireAccount(Player p)
    {
        if (p.IsGuest || p.IsBot)
        {
            throw new ApiException(AfterRound1.Api.Auth.GuestPolicy.AccountRequiredCode, "Create a free account to keep what you find in the hunt.", 403);
        }
    }

    /// <summary>The player tapped a cowrie (index <paramref name="index"/>) on <paramref name="page"/>.</summary>
    public PuzzleClaim Find(Player p, int index, string? page)
    {
        RequireAccount(p);
        var day = Plan(_calendar.Today);
        if (index < 0 || index >= day.Clues.Count || !string.Equals(day.Clues[index].Page, page, StringComparison.Ordinal))
        {
            throw new ApiException("NO_COWRIE", "There's no cowrie there today.", 404);
        }

        return Counted(p, Update(p, day, row =>
        {
            if ((row.Found & (1 << index)) != 0)
            {
                return (false, "You already found this one.", 0L, null);
            }

            row.Found |= 1 << index;
            var left = CodeLength - System.Numerics.BitOperations.PopCount((uint)row.Found);
            Pay(p, CoinsPerCowrie, $"puzzle:{p.Id}:{day.Date:yyyyMMdd}:cowrie:{index}", "puzzle_cowrie");
            return (true, left > 0 ? $"Cowrie found! Its number is {day.Clues[index].Digit}. {left} more hiding today." : $"Cowrie found! Its number is {day.Clues[index].Digit}. You have every digit: crack the code.", CoinsPerCowrie, null);
        }), AfterRound1.Api.Economy.MissionKind.HuntCowrie);
    }

    public PuzzleClaim SolveRiddle(Player p, string? answer)
    {
        RequireAccount(p);
        var day = Plan(_calendar.Today);
        var guess = AfterRound1.Api.Moderation.FraudService.NormalizeAnswer(answer);
        return Update(p, day, row =>
        {
            if (row.RiddleSolved)
            {
                return (false, "You already solved today's riddle.", 0L, null);
            }

            if (row.WrongRiddles >= MaxWrongTries)
            {
                throw new ApiException("TOO_MANY_TRIES", "That's enough guesses for today. A new riddle comes tomorrow.", 429);
            }

            if (!Riddles[day.RiddleIndex].A.Any(a => AfterRound1.Api.Moderation.FraudService.NormalizeAnswer(a) == guess))
            {
                row.WrongRiddles++;
                return (false, $"Not quite. {MaxWrongTries - row.WrongRiddles} guesses left today.", 0L, null);
            }

            row.RiddleSolved = true;
            Pay(p, RiddleCoins, $"puzzle:{p.Id}:{day.Date:yyyyMMdd}:riddle", "puzzle_riddle");
            return (true, "Correct! The elders are proud of you.", RiddleCoins, null);
        });
    }

    public PuzzleClaim SolveCode(Player p, string? code)
    {
        RequireAccount(p);
        var day = Plan(_calendar.Today);
        var digits = new string((code ?? "").Where(char.IsAsciiDigit).ToArray());
        var answer = string.Concat(day.Clues.Select(c => c.Digit));
        return Counted(p, Update(p, day, row =>
        {
            if (row.CodeSolved)
            {
                return (false, "You already cracked today's code.", 0L, null);
            }

            if (row.WrongCodes >= MaxWrongTries)
            {
                throw new ApiException("TOO_MANY_TRIES", "That's enough tries for today. New cowries hide tomorrow.", 429);
            }

            if (digits != answer)
            {
                row.WrongCodes++;
                return (false, $"Wrong code. Find every cowrie and read the digits in order. {MaxWrongTries - row.WrongCodes} tries left today.", 0L, null);
            }

            row.CodeSolved = true;
            var prize = day.ItemDay ? PrizeFor(p, day.Date) : null;
            if (prize is not null)
            {
                _shop.AddToInventory(new InventoryItem(p.Id, prize.Id, _clock.UtcNow, "puzzle"));
                row.PrizeItemId = prize.Id;
                _notices.Add(p.Id, "gift", $"You found {prize.Name}!", "Today's hidden code unlocked it. Equip it from the shop.", prize.Id);
                return (true, $"Code cracked! {prize.Name} is yours.", 0L, ContentService.View(prize));
            }

            Pay(p, CodeCoins, $"puzzle:{p.Id}:{day.Date:yyyyMMdd}:code", "puzzle_code");
            return (true, $"Code cracked! +{CodeCoins} Game Coins.", CodeCoins, null);
        }), AfterRound1.Api.Economy.MissionKind.HuntCode);
    }

    /// <summary>A mid-tier item the player doesn't own: Common or Rare, sold for coins, never a Legendary or Mythic or a powered character.</summary>
    private CatalogItem? PrizeFor(Player p, DateOnly day)
    {
        var pool = _store.Catalog.Values
            .Where(i => i.Enabled && !i.StoryOnly && i.Unlock is null && i.PriceGameCoins > 0 && i.Tier is ItemTier.Common or ItemTier.Rare && !i.Diabolical
                        && i.Category is CatalogCategory.HandSkin or CatalogCategory.Outfit or CatalogCategory.RoomTheme or CatalogCategory.ChantPack or CatalogCategory.Character
                        && !_shop.Owns(p.Id, i))
            .OrderBy(i => i.Id, StringComparer.Ordinal)
            .ToList();
        return pool.Count == 0 ? null : pool[Math.Abs(HashCode.Combine(p.Id, day.DayNumber)) % pool.Count];
    }

    private void Pay(Player p, long coins, string key, string reason)
    {
        coins = _economy.FaucetCoins(p.Id, LagosFaucet.Puzzle, coins);
        if (coins > 0 && _economy.FindByIdempotencyKey(key) is null)
        {
            _economy.Post(p.Id, Currency.GameCoins, coins, reason, "puzzle", key, key, "puzzle");
        }
    }

    /// <summary>A cowrie found or the code cracked counts for the Lagos Life daily missions.</summary>
    private PuzzleClaim Counted(Player p, PuzzleClaim claim, AfterRound1.Api.Economy.MissionKind kind)
    {
        if (claim.Ok)
        {
            _missions?.Record(p.Id, kind);
        }

        return claim;
    }

    private PuzzleClaim Update(Player p, Day day, Func<PuzzleDayRow, (bool Ok, string Message, long Coins, CatalogItemView? Item)> change)
    {
        var result = _db.Tx(ctx =>
        {
            _db.LockPlayer(p.Id);
            var row = ctx.PuzzleDays.AsNoTracking().FirstOrDefault(x => x.PlayerId == p.Id && x.Day == day.Date);
            var isNew = row is null;
            row ??= new PuzzleDayRow { PlayerId = p.Id, Day = day.Date };
            var outcome = change(row);
            row.UpdatedAt = _clock.UtcNow;
            if (isNew)
            {
                ctx.PuzzleDays.Add(row);
            }
            else
            {
                ctx.PuzzleDays.Update(row);
            }

            return (outcome, row);
        });
        return new PuzzleClaim(result.outcome.Ok, result.outcome.Message, result.outcome.Coins, result.outcome.Item, View(p, day, result.row));
    }
}
