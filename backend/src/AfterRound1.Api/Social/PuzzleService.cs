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

    /// <summary>
    /// The daily riddles: classics told across Nigeria and the rest of Africa, and everyday Naija life. Each answer list holds what a player
    /// may reasonably type ("a", "the" and a plural "s" are ignored when checking). Days go through the whole list before any comes back
    /// (<see cref="RiddleIndexFor"/>), so add freely: the more there are, the longer before a repeat.
    /// </summary>
    public static readonly (string Q, string[] A)[] Riddles =
    [
        // ---- the first set
        ("I have a head and a tail but no body. Market women count me all day.", ["coin", "kobo", "naira", "money"]),
        ("The more you take, the more you leave behind on the dusty road.", ["footsteps", "footstep", "steps", "footprints"]),
        ("I run round the compound but never move. I keep the goats in and the thieves out.", ["fence", "wall"]),
        ("I am full of holes but I still hold water from the well.", ["sponge"]),
        ("What gets wetter the more it dries, after you bath?", ["towel"]),
        ("I have hands but cannot lay a single finger. I tell you when break time is over.", ["clock", "watch", "wall clock"]),
        ("What has many teeth but cannot chew even soft dodo?", ["comb"]),
        ("I go up when the rain comes down, and I close when the sun comes out.", ["umbrella"]),
        ("I have a neck but no head, and I wear a cap. Mama keeps palm oil inside me.", ["bottle"]),
        ("The poor have me, the rich need me, and if you eat me you will die.", ["nothing"]),
        ("What can you catch but never throw, especially in harmattan?", ["cold", "catarrh", "flu"]),
        ("I have keys but open no door. Your teacher types the exam on me.", ["keyboard", "typewriter", "computer", "laptop"]),
        ("I follow you to school and back, I copy every dance you do, and I disappear when NEPA takes light at night.", ["shadow"]),
        ("Five brothers live in one house; when they all go out together you get five points.", ["fingers", "hand", "five fingers"]),
        ("I fly without wings and I cry without eyes. Farmers dance when I come.", ["cloud", "rain", "rain cloud"]),
        ("What is always in front of you on the road, but you can never reach it?", ["future", "tomorrow"]),
        ("What has an eye but cannot see? Mama uses it to mend your school uniform.", ["needle"]),
        ("I am taken from a mine and shut up in a wooden case. Every pupil uses me but I never come back out.", ["pencil lead", "lead", "pencil", "graphite"]),

        // ---- told across Nigeria and Africa
        ("My water stands upright. You peel me, chew me and spit out what is left.", ["sugarcane", "sugar cane", "cane"]),
        ("The king's son wears many coats. Whoever undresses him ends up crying.", ["onion"]),
        ("A small house full of soldiers, every one of them wearing a red cap.", ["matchbox", "matches", "match", "box of matches"]),
        ("The rich man keeps me in his pocket, the poor man throws me away on the road.", ["catarrh", "mucus", "snot"]),
        ("I was born in water and I live in water, but put me back in water and I die.", ["salt"]),
        ("Two brothers live on either side of one hill. They both watch the world, but they never see each other.", ["eyes"]),
        ("Two sisters sit on either side of your head. They hear every gist but never see each other.", ["ears"]),
        ("A house with no door and no window. Break it, and Mama fries what is inside for breakfast.", ["egg"]),
        ("I eat and eat and I am never full; give me water to drink and I die.", ["fire"]),
        ("I am tall when I am young and short when I am old. When NEPA takes light, I am the one you call.", ["candle"]),
        ("A small horse runs through Mama's cloth and its long tail follows it everywhere it goes.", ["needle and thread", "needle", "thread"]),
        ("I talk back to you from the hills and the empty hall, but I never start the gist.", ["echo"]),
        ("The man who makes me sells me; the man who buys me never uses me; the man who uses me never sees me.", ["coffin", "casket"]),
        ("I am always coming but I never arrive.", ["tomorrow"]),
        ("What belongs to you, but your friends use it far more than you do?", ["name", "your name"]),
        ("What goes round the house and in the house, but never touches the house?", ["sun", "sunlight", "sunshine", "light"]),
        ("I have a mouth but never eat, a bed but never sleep, and I run all day without legs.", ["river", "stream"]),
        ("I have no wings but I fly; children run after my string in harmattan.", ["kite"]),
        ("What has a bark but no bite, and gives you shade in the compound?", ["tree"]),
        ("What can you break without ever touching it?", ["promise", "silence", "heart"]),
        ("Say my name and I am gone.", ["silence"]),
        ("The more of me there is, the less you see. NEPA brings me every night.", ["darkness", "dark"]),
        ("I fill the whole room, yet I take up no space at all.", ["light", "air"]),
        ("What has words in it but never speaks?", ["book"]),
        ("What gets bigger the more you take away from it?", ["hole", "pit"]),
        ("What has legs but cannot walk, and holds the plates at dinner?", ["table", "chair", "stool"]),
        ("What tastes better than it smells?", ["tongue"]),
        ("The more you use me, the sharper I get. You carry me in your head.", ["brain", "mind"]),
        ("I travel all over the world, yet I stay in one corner of the envelope.", ["stamp", "postage stamp"]),

        // ---- Naija life
        ("Every Nigerian party has me: the red rice that the whole of West Africa argues about.", ["jollof", "jollof rice"]),
        ("I am pounded in a mortar, served with egusi, and swallowed without chewing.", ["pounded yam", "iyan", "yam", "fufu", "swallow"]),
        ("I grow under the ground. Mama boils me, fries me and pounds me, and the New Yam Festival is mine.", ["yam"]),
        ("I am red and oily, and Mama starts nearly every soup with me.", ["palm oil", "red oil", "oil"]),
        ("Green coat, white milk inside, and a hard head the climber knocks down from the tall tree.", ["coconut"]),
        ("I wear a crown but I am not a king. My skin is rough, but my inside is sweet and yellow.", ["pineapple"]),
        ("Green outside, red inside, my black children are hidden in my belly and you spit them out.", ["watermelon", "water melon"]),
        ("I am yellow when I am ready, and monkeys love me. You eat me with groundnut on the road.", ["banana", "plantain"]),
        ("Soak me in water with sugar and milk, and I become the student's best friend at the end of the month.", ["garri", "gari", "eba"]),
        ("I am sliced, I am fried, I am golden and sweet, and I sit beside jollof at every owambe.", ["dodo", "plantain", "fried plantain"]),
        ("I am a yellow bus that never rests in Lagos. My conductor shouts 'Oshodi! Oshodi!'", ["danfo", "bus", "molue"]),
        ("I have three wheels and I squeeze through the traffic. Some call me Napep.", ["keke", "keke napep", "tricycle", "napep"]),
        ("I have two wheels, my rider asks 'where you dey go?', and I fly through the go-slow.", ["okada", "motorcycle", "motorbike", "bike"]),
        ("I have three eyes, red, yellow and green, and I stand at the junction telling cars what to do.", ["traffic light", "traffic lights"]),
        ("When I come back at night the whole street shouts 'Up ___!' What am I?", ["nepa", "light", "phcn", "electricity", "power"]),
        ("I roar all night in the compound when NEPA takes light, and I drink fuel like water.", ["generator", "gen", "i better pass my neighbour"]),
        ("I am tied at the waist and I sweep the whole compound every morning.", ["broom", "igbale"]),
        ("Everyone cuts me and shares me round, but nobody eats me. The player who says 'last card' is happy.", ["whot", "cards", "playing cards", "deck of cards", "card"]),
        ("I am black and white, and you can read me all over: Papa buys me at the newsstand every morning.", ["newspaper", "paper"]),
        ("Kids hide behind me, then jump out: '1, 2, 3, I see you!' What game is it?", ["hide and seek", "hide and go seek"]),
        ("I have a ring but no finger. Mama shouts 'hello?' into me.", ["phone", "telephone", "mobile phone", "handset"]),
        ("I have four wheels and I fly, and I come to carry the compound's dustbin.", ["refuse truck", "garbage truck", "dustbin truck", "waste truck", "psp truck", "refuse van"]),
        ("What kind of tree can you carry in your hand?", ["palm", "palm tree"]),
        ("I have a thumb and four fingers, but I am not alive. You wear me when it is cold.", ["glove"]),
        ("What has a head and a foot and four legs, and you lie on it at night?", ["bed"]),

        // ---- think-again riddles
        ("Which month has 28 days?", ["all of them", "all", "every month", "all months"]),
        ("A man walked in the rain with no umbrella and no cap, but not one hair on his head got wet. How?", ["bald", "he is bald", "he was bald", "no hair"]),
        ("Which is heavier: a bag of garri or a bag of feathers, if both weigh one kilo?", ["same", "neither", "they weigh the same", "both", "equal"]),
        ("A cock lays an egg on top of the church roof. Which side does the egg roll down?", ["none", "neither", "cocks dont lay eggs", "no egg", "roosters dont lay eggs", "it doesnt"]),
        ("What is in the middle of Lagos?", ["g", "letter g", "the letter g"]),
        ("What comes once in a minute, twice in a moment, but never in a thousand years?", ["m", "letter m", "the letter m"]),
        ("What appears twice in a week, once in a year, but never in a day?", ["e", "letter e", "the letter e"]),
        ("What starts with T, ends with T, and is full of T?", ["teapot", "tea pot", "kettle"]),
        ("What can you hold in your right hand but never in your left hand?", ["left hand", "your left hand", "left elbow", "your left elbow"]),
        ("What word becomes shorter when you add two letters to it?", ["short"]),
        ("Before Zuma Rock was found, what was the biggest rock in Abuja?", ["zuma rock", "zuma"]),
        ("Mr and Mrs Bigger have a baby. Who is the biggest of the three?", ["baby", "the baby"]),
        ("What kind of room has no doors and no windows?", ["mushroom"]),
        ("What goes up and never comes down?", ["age", "your age"]),
        ("What has a bottom at the top?", ["legs", "your legs", "leg"]),
        ("What is full of keys but cannot open a single lock? (Hint: it makes music, not typing.)", ["piano", "keyboard"]),
        ("Steamed in leaves and made from beans, I am sold with pap or custard in the morning.", ["moi moi", "moin moin", "moimoi", "moinmoin", "moi-moi"]),
        ("I have cities but no houses, rivers but no water, and roads but no cars.", ["map"]),
        ("I am made of ground beans, fried in hot oil at the street corner, and eaten with bread or pap.", ["akara", "kosai", "bean cake", "beancake"]),
        ("What has many rings but no fingers? (Hint: cut it down and count them.)", ["tree", "tree trunk", "trunk"]),
        ("If you have me, you want to share me. If you share me, you no longer have me.", ["secret", "a secret"]),
        ("Once it breaks between two friends, it is very hard to mend.", ["trust", "friendship", "promise"]),
        ("I run all harmattan but I have no legs, and I live in the middle of your face.", ["nose", "runny nose", "catarrh"]),
        ("I am lighter than a feather, yet the strongest man cannot hold me for more than a few minutes.", ["breath", "your breath"]),
        ("I have a tongue but cannot taste, a sole but no spirit, and you wear me to church on Sunday.", ["shoe", "shoes", "sandal", "canvas"]),
    ];

    /// <summary>
    /// Which riddle a day gets: the days walk through the whole list in a fixed shuffled order (keyed per deployment), so no riddle
    /// comes back until every other one has had its day. Picking one at random each day repeated within a week.
    /// </summary>
    public static int RiddleIndexFor(DateOnly date, byte[] key)
    {
        var order = Enumerable.Range(0, Riddles.Length).ToArray();
        new Random(BitConverter.ToInt32(SHA256.HashData([.. key, .. "riddles"u8]), 0)).Shuffle(order);
        return order[((date.DayNumber % order.Length) + order.Length) % order.Length];
    }

    /// <summary>A riddle answer, forgiving the small things: case, punctuation, "a/an/the" in front and a plural "s".</summary>
    public static bool RiddleMatches(string? guess, IEnumerable<string> accepted)
    {
        static string Core(string? s)
        {
            var n = AfterRound1.Api.Moderation.FraudService.NormalizeAnswer(s);
            n = System.Text.RegularExpressions.Regex.Replace(n, @"^(a|an|the|my|your)\s+", "");
            n = n.Replace(" ", "");
            return n.Length > 3 && n.EndsWith('s') ? n[..^1] : n;
        }

        var g = Core(guess);
        return g.Length > 0 && accepted.Any(a => Core(a) == g);
    }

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
        _ = rng.Next(); // the riddle used to be drawn here; kept so the rest of the day's plan (the item day) doesn't change
        return new Day(date, clues, RiddleIndexFor(date, _key), rng.Next(4) == 0);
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

            if (!RiddleMatches(answer, Riddles[day.RiddleIndex].A))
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
