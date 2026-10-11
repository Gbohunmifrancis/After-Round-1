using AfterRound1.Api.Domain;
using AfterRound1.Api.Economy;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;

namespace AfterRound1.Api.Content;

public sealed record StarterAvatarView(string Id, string Name, string Src);

/// <summary>A character's picture in the chooser: usable when <paramref name="Owned"/>, otherwise shown locked with how to get it.</summary>
public sealed record CharacterAvatarView(string CharacterId, string Name, string Src, string Tier, long PriceGameCoins, string? Unlock, bool Owned);

public sealed record AvatarOptionsView(string Current, string? CurrentCharacterId, IReadOnlyList<StarterAvatarView> Starters, IReadOnlyList<CharacterAvatarView> Characters);

/// <summary>
/// Profile pictures. Everyone picks from a few free starter faces; a character's picture can be used only by someone who owns that
/// character, and it follows the character: an admin re-art changes it (ContentService.SyncPicturesFor), losing the character puts the
/// player back on a starter face. A picture never changes powers; those come from the equipped character only.
/// </summary>
public sealed class AvatarService
{
    /// <summary>The free starter faces offered at sign-up and in the profile.</summary>
    public static readonly IReadOnlyList<StarterAvatarView> Starters =
    [
        new("avatar-1", "Korede", "/assets/avatars/avatar-1.webp"),
        new("avatar-2", "Tunde", "/assets/avatars/avatar-2.webp"),
        new("avatar-3", "Amina", "/assets/avatars/avatar-3.webp"),
        new("avatar-4", "Kemi", "/assets/avatars/avatar-4.webp"),
        new("avatar-5", "Chidi", "/assets/avatars/avatar-5.webp"),
        new("avatar-9", "Emeka", "/assets/avatars/avatar-9.webp"),
        new("avatar-10", "Ngozi", "/assets/avatars/avatar-10.webp"),
        new("avatar-12", "Zara", "/assets/avatars/avatar-12.webp"),
    ];

    /// <summary>Old starter faces that are paid characters' art (Tunde Rockz, Kechi): players on them are moved to a starter face.</summary>
    public static readonly IReadOnlySet<string> LookAlikes = new HashSet<string> { "avatar-6", "avatar-7" };

    public const string CharacterPrefix = "char:";

    private readonly InMemoryStore _store;
    private readonly ShopService _shop;
    private readonly PlayerRepository _players;
    private readonly NoticeService _notices;
    private readonly ILogger<AvatarService> _log;

    public AvatarService(InMemoryStore store, ShopService shop, PlayerRepository players, NoticeService notices, ILogger<AvatarService> log)
    {
        _store = store;
        _shop = shop;
        _players = players;
        _notices = notices;
        _log = log;
    }

    public static bool IsStarter(string? id) => id is not null && Starters.Any(s => s.Id == id);

    /// <summary>The requested starter face, or a random one (sign-up and guests: anything else is not allowed).</summary>
    public static string StarterOr(string? requested) => IsStarter(requested?.Trim()) ? requested!.Trim() : Starters[Random.Shared.Next(Starters.Count)].Id;

    /// <summary>A character's face: its avatar art, else its main art.</summary>
    public static string? ArtOf(CatalogItem character) =>
        character.Assets.TryGetValue("avatar", out var a) && !string.IsNullOrWhiteSpace(a) ? a : character.AssetUrl;

    public AvatarOptionsView Options(Player p)
    {
        var characters = _store.Catalog.Values
            .Where(c => c.Category == CatalogCategory.Character && ArtOf(c) is not null)
            .Select(c => (c, owned: _shop.Owns(p.Id, c)))
            // Story characters (gods) show only once won; disabled ones only while still owned.
            .Where(x => x.owned || (x.c.Enabled && !x.c.StoryOnly && AfterRound1.Api.Economy.LagosLifeEconomy.VisibleTo(x.c, p)))
            .OrderByDescending(x => x.owned).ThenBy(x => x.c.SortOrder).ThenBy(x => x.c.PriceGameCoins).ThenBy(x => x.c.Name)
            .Select(x => new CharacterAvatarView(x.c.Id, x.c.Name, ArtOf(x.c)!, x.c.Tier.ToString(), x.c.PriceGameCoins, x.c.Unlock, x.owned))
            .ToList();
        return new AvatarOptionsView(p.AvatarId, p.AvatarCharacterId, Starters, characters);
    }

    /// <summary>Sets the player's picture: a starter face id, or <c>char:{characterId}</c> for a character they own.</summary>
    public void Choose(Player p, string? choice)
    {
        var id = choice?.Trim() ?? "";
        if (IsStarter(id))
        {
            _players.Update(p, x =>
            {
                x.AvatarId = id;
                x.AvatarCharacterId = null;
            });
            return;
        }

        if (id.StartsWith(CharacterPrefix, StringComparison.Ordinal)
            && _store.Catalog.TryGetValue(id[CharacterPrefix.Length..], out var character)
            && character.Category == CatalogCategory.Character
            && ArtOf(character) is { } art)
        {
            if (!_shop.Owns(p.Id, character))
            {
                throw new ApiException("AVATAR_LOCKED", $"Unlock {character.Name} first to use their picture.", 403);
            }

            _players.Update(p, x =>
            {
                x.AvatarId = art;
                x.AvatarCharacterId = character.Id;
            });
            return;
        }

        // The picture they already have (an older face) can be kept; anything else isn't a choice.
        if (id == p.AvatarId)
        {
            return;
        }

        throw new ApiException("INVALID_AVATAR", "Pick one of the starter faces or a character you own.");
    }

    /// <summary>The player lost a character: if it was their picture, back to a starter face.</summary>
    public void CharacterLost(Player p, string characterId)
    {
        if (p.AvatarCharacterId == characterId)
        {
            _players.Update(p, x =>
            {
                x.AvatarId = StarterOr(null);
                x.AvatarCharacterId = null;
            });
        }
    }

    /// <summary>
    /// Startup clean-up (idempotent): players on a look-alike starter face, or on a character picture they don't own, get a starter face and
    /// a notice; players on a picture of a character they do own get linked to it so it follows re-arts.
    /// </summary>
    public int Tidy()
    {
        var byArt = _store.Catalog.Values
            .Where(c => c.Category == CatalogCategory.Character && ArtOf(c) is not null)
            .GroupBy(c => ArtOf(c)!)
            .ToDictionary(g => g.Key, g => g.ToList());
        var changed = 0;
        foreach (var p in _store.Players.Values.Where(p => !p.IsBot).ToList())
        {
            try
            {
                if (LookAlikes.Contains(p.AvatarId))
                {
                    Reset(p, "Your starter face changed",
                        "Kechi and Tunde Rockz are characters with powers, so their faces now come with the character. Pick a new face in your profile any time.");
                    changed++;
                }
                else if (p.AvatarCharacterId is { } linked)
                {
                    if (!_store.Catalog.TryGetValue(linked, out var c) || !_shop.Owns(p.Id, c))
                    {
                        Reset(p, "Your picture changed", "That character's picture is for players who have the character. Pick another face in your profile.");
                        changed++;
                    }
                }
                else if (p.AvatarId.StartsWith('/'))
                {
                    var own = byArt.GetValueOrDefault(p.AvatarId)?.FirstOrDefault(c => _shop.Owns(p.Id, c));
                    if (own is not null)
                    {
                        _players.Update(p, x => x.AvatarCharacterId = own.Id);
                    }
                    else
                    {
                        Reset(p, "Your picture changed", "That picture belongs to a character you don't have yet. Pick another face in your profile, or unlock the character in the Shop.");
                    }

                    changed++;
                }
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Could not tidy the picture of {PlayerId}", p.Id);
            }
        }

        if (changed > 0)
        {
            _log.LogInformation("Tidied {Count} profile pictures", changed);
        }

        return changed;
    }

    private void Reset(Player p, string title, string body)
    {
        _players.Update(p, x =>
        {
            x.AvatarId = StarterOr(null);
            x.AvatarCharacterId = null;
        });
        if (!p.IsGuest)
        {
            _notices.Add(p.Id, "avatar_reset", title, body);
        }
    }
}
