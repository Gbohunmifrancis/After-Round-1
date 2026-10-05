using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Game;

public sealed record PlayerView(string Id, string DisplayName, string? Username, bool IsGuest, string AvatarId, string? City, string Tagline, int Level, long Xp, long XpIntoLevel, long XpForNextLevel, int Wins, int Losses, int Draws, int WinStreak, int BestWinStreak, int MatchesPlayed, bool IsBot, bool Online,
    string EquippedHandSkin, string EquippedOutfit, string EquippedRoomTheme, string EquippedChantPack);

public sealed class PlayerService
{
    private readonly InMemoryStore _store;
    private readonly AfterRound1.Api.Content.ContentService _content;
    private readonly EconomyService _economy;
    private readonly ISystemClock _clock;
    private readonly GameOptions _game;

    public PlayerService(InMemoryStore store, EconomyService economy, ISystemClock clock, IOptions<GameOptions> game, AfterRound1.Api.Content.ContentService content)
    {
        _store = store;
        _content = content;
        _economy = economy;
        _clock = clock;
        _game = game.Value;
    }

    public Player CreateGuest(string? displayName, string? avatarId)
    {
        var name = string.IsNullOrWhiteSpace(displayName) ? $"Player{Random.Shared.Next(100, 999)}" : displayName.Trim();
        if (name.Length > 24)
        {
            name = name[..24];
        }

        var player = new Player
        {
            Id = Ids.New("plr"),
            DisplayName = name,
            AvatarId = string.IsNullOrWhiteSpace(avatarId) ? $"avatar-{Random.Shared.Next(1, 13)}" : avatarId,
            CreatedAt = _clock.UtcNow,
            LastSeenAt = _clock.UtcNow,
            City = "Lagos",
            Tagline = "Quick hands. Big brain.",
        };
        _store.Players[player.Id] = player;
        if (_game.StarterGameCoins > 0)
        {
            _economy.Post(player.Id, Currency.GameCoins, _game.StarterGameCoins, "starter_grant", "player", player.Id, $"starter:{player.Id}");
        }

        return player;
    }

    /// <summary>
    /// A computer opponent. Bots are characters from the catalogue (admins name them, give them art and powers);
    /// each character has one persistent bot player, so bots keep their record and rank on the leaderboard.
    /// </summary>
    public Player CreateBot(int index, AfterRound1.Rules.Bots.BotDifficulty difficulty = AfterRound1.Rules.Bots.BotDifficulty.Sharp, ISet<string>? excludeCharacters = null) =>
        _content.BotFor(difficulty, index, excludeCharacters);

    public Player Require(string id) => _store.Players.GetValueOrDefault(id) ?? throw ApiException.NotFound("Player");

    public void Touch(string id)
    {
        if (_store.Players.TryGetValue(id, out var p))
        {
            p.LastSeenAt = _clock.UtcNow;
        }
    }

    /// <summary>Bots are always available; people are online while connected or seen in the last 90 seconds.</summary>
    public bool IsOnline(Player p) => p.IsBot || (_clock.UtcNow - p.LastSeenAt).TotalSeconds < 90;

    public LevelProgress Progress(Player p) => Progression.For(_economy.GetBalance(p.Id).RoundPoints);

    public PlayerView View(Player p)
    {
        var lp = Progress(p);
        return new(p.Id, p.DisplayName, p.Username, p.IsGuest, p.AvatarId, p.City, p.Tagline, lp.Level, lp.Xp, lp.XpIntoLevel, lp.XpForNextLevel, p.Wins, p.Losses, p.Draws, p.WinStreak, p.BestWinStreak, p.MatchesPlayed, p.IsBot, IsOnline(p),
            p.EquippedHandSkin, p.EquippedOutfit, p.EquippedRoomTheme, p.EquippedChantPack);
    }

    public IReadOnlyList<PlayerView> Online(string? exceptId, int take = 30) =>
        _store.Players.Values.Where(p => !p.IsBot && p.Id != exceptId && IsOnline(p)).OrderByDescending(p => p.LastSeenAt).Take(take).Select(View).ToList();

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
