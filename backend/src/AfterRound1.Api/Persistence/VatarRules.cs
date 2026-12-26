namespace AfterRound1.Api.Persistence;

/// <summary>
/// What Vatar's Developer Agreement asks of our database. The migration FollowVatarRules ran both statements as they stand: a further
/// clean-up is a migration of its own.
/// </summary>
public static class VatarRules
{
    /// <summary>
    /// Section 4: no tracking, fingerprinting or profiling of the players of Vatar's worlds. So nothing about a Lagos Life player's device,
    /// browser, network, sittings or days is written any more (Auth/VatarSignIn.cs, Auth/TokenService.cs, Social/FeedbackService.cs,
    /// Analytics/ActivityTracker.cs), and this takes out what earlier versions had kept, for them and nobody else. What stays is what the
    /// game itself needs: the account, its coins, items, matches and places.
    /// </summary>
    public const string ForgetSql = """
        DELETE FROM device_sightings WHERE player_id IN (SELECT id FROM players WHERE vatar_id IS NOT NULL);
        DELETE FROM player_sessions WHERE player_id IN (SELECT id FROM players WHERE vatar_id IS NOT NULL);
        DELETE FROM player_activity_days WHERE player_id IN (SELECT id FROM players WHERE vatar_id IS NOT NULL);
        DELETE FROM player_platform_days WHERE player_id IN (SELECT id FROM players WHERE vatar_id IS NOT NULL);
        DELETE FROM match_platforms WHERE player_id IN (SELECT id FROM players WHERE vatar_id IS NOT NULL);
        UPDATE refresh_tokens SET user_agent = NULL WHERE user_agent IS NOT NULL AND player_id IN (SELECT id FROM players WHERE vatar_id IS NOT NULL);
        UPDATE feedback SET user_agent = NULL WHERE user_agent IS NOT NULL AND player_id IN (SELECT id FROM players WHERE vatar_id IS NOT NULL);
        """;

    /// <summary>
    /// Section 11: the game may say "Available in Lagos Life" and use the name nowhere else. The new texts are in the code; these are the
    /// ones earlier versions had written into rows (anything an admin or a player has written themselves since stays). And a pack of coins
    /// says what it is enough for: "Starter pack: a Common hand" read as if the hand came with it, and it costs more than the pack gives
    /// (their review: clear names, honest prices).
    /// </summary>
    public const string NamesSql = """
        UPDATE players SET tagline = '' WHERE tagline = 'Came through from Lagos Life.';
        UPDATE catalog_items SET description = replace(replace(description,
            'The Crown of Lagos. Lagos Life players only: win the week on the Lagos Life board', 'The Crown of Lagos: win the week on the board'),
            'on the Lagos Life board', 'on the board') WHERE id = 'char-ade-eko' AND description LIKE '%Lagos Life%';
        UPDATE catalog_items SET description = CASE description
            WHEN 'Starter pack: a Common hand or a chant.' THEN 'A small top-up towards your next hand.'
            WHEN 'Kechi, or a Common hand with change.' THEN 'Enough for Kechi, or for a Common hand with change.'
            WHEN 'Owambe pack: any Rare character or hand.' THEN 'Enough for any Rare character or hand.'
            WHEN 'Big Man pack: a Legendary, like Madam Koi-Koi.' THEN 'Enough for a Legendary, like Madam Koi-Koi.'
            WHEN 'Chairman pack: a Mythic hand, or The Conductor and more.' THEN 'Enough for a Mythic hand, or for The Conductor and more.'
            ELSE description END
            WHERE id IN ('coins-500', 'coins-1200', 'coins-3000', 'coins-10000', 'coins-25000');
        """;
}
