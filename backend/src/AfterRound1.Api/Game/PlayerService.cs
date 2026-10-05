using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;

namespace AfterRound1.Api.Game;

public sealed record PlayerView(string Id, string DisplayName, string? Username, string AvatarId, string? City, string Tagline, int Level, long Xp, long XpIntoLevel, long XpForNextLevel, int Wins, int Losses, int Draws, int WinStreak, int BestWinStreak, int MatchesPlayed, bool IsBot, bool Online,
    string EquippedHandSkin, string EquippedOutfit, string EquippedRoomTheme, string EquippedChantPack, bool IsGuest = false);

public sealed class PlayerService
{
    private readonly InMemoryStore _store;
    private readonly AfterRound1.Api.Content.ContentService _content;
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;
    private readonly PlayerRepository _repository;

    public PlayerService(InMemoryStore store, EconomyService economy, ISystemClock clock, AfterRound1.Api.Content.ContentService content, PlayerRepository repository)
    {
        _store = store;
        _content = content;
        _economy = economy;
        _clock = clock;
        _repository = repository;
    }

    /// <summary>Applies a change to a player and writes it (see PlayerRepository).</summary>
    public void Update(Player player, Action<Player> change) => _repository.Update(player, change);

    /// <summary>
    /// A computer opponent. Bots are characters from the catalogue (admins name them, give them art and powers);
    /// each character has one persistent bot player, so bots keep their record and rank on the leaderboard.
    /// </summary>
    public Player CreateBot(int index, AfterRound1.Rules.Bots.BotDifficulty difficulty = AfterRound1.Rules.Bots.BotDifficulty.Sharp, ISet<string>? excludeCharacters = null) =>
        _content.BotFor(difficulty, index, excludeCharacters);

    public Player? Find(string id) => _store.Players.GetValueOrDefault(id);

    public Player Require(string id) => _store.Players.GetValueOrDefault(id) ?? throw ApiException.NotFound("Player");

    public void Touch(string id)
    {
        if (_store.Players.TryGetValue(id, out var p))
        {
            _repository.Touch(p);
        }
    }

    /// <summary>Bots are always available; people are online while connected or seen in the last 90 seconds.</summary>
    public bool IsOnline(Player p) => p.IsBot || (_clock.UtcNow - p.LastSeenAt).TotalSeconds < 90;

    public LevelProgress Progress(Player p) => Progression.For(_economy.GetBalance(p.Id).RoundPoints);

    public PlayerView View(Player p)
    {
        var lp = Progress(p);
        return new(p.Id, p.DisplayName, p.Username, p.AvatarId, p.City, p.Tagline, lp.Level, lp.Xp, lp.XpIntoLevel, lp.XpForNextLevel, p.Wins, p.Losses, p.Draws, p.WinStreak, p.BestWinStreak, p.MatchesPlayed, p.IsBot, IsOnline(p),
            p.EquippedHandSkin, p.EquippedOutfit, p.EquippedRoomTheme, p.EquippedChantPack, p.IsGuest);
    }

    /// <summary>
    /// People seen in the last 90 seconds, most recent first. The scan over every cached player is shared: it runs at most once a second
    /// (the challenge page polls this), and keeps the 100 most recent.
    /// </summary>
    public IReadOnlyList<PlayerView> Online(string? exceptId, int take = 30)
    {
        var cached = _online;
        if (cached is null || System.Diagnostics.Stopwatch.GetElapsedTime(cached.At) > TimeSpan.FromSeconds(1))
        {
            var recent = _store.Players.Values.Where(p => !p.IsBot && IsOnline(p) && !p.IsSuspendedAt(_clock.UtcNow)).OrderByDescending(p => p.LastSeenAt).Take(101).ToList();
            _online = cached = new OnlineList(System.Diagnostics.Stopwatch.GetTimestamp(), recent);
        }

        return cached.Players.Where(p => p.Id != exceptId && IsOnline(p)).Take(Math.Clamp(take, 1, 100)).Select(View).ToList();
    }

    private sealed record OnlineList(long At, IReadOnlyList<Player> Players);

    private volatile OnlineList? _online;

    public static MatchPlayer ToMatchPlayer(Player p, AfterRound1.Rules.Bots.BotDifficulty? difficulty = null) => new()
    {
        PlayerId = p.Id,
        DisplayName = p.DisplayName,
        AvatarId = p.AvatarId,
        HandSkin = p.EquippedHandSkin,
        IsBot = p.IsBot,
        Difficulty = difficulty ?? p.BotDifficulty,
        LastSeenAt = p.LastSeenAt,
    };
}
