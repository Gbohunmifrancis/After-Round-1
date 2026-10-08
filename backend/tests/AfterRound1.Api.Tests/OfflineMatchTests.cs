using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace AfterRound1.Api.Tests;

public sealed class OfflineFactory : AppFactory;

public class OfflineMatchTests : IClassFixture<OfflineFactory>
{
    private readonly OfflineFactory _factory;

    public OfflineMatchTests(OfflineFactory factory) => _factory = factory;

    // First to 3: the player calls 5, the computer 6; every drop totals 5, so the player hits three times in a row.
    private static object Match(string id, object[]? drops = null, int seconds = 60) => new
    {
        clientMatchId = id,
        scoreTarget = 3,
        difficulty = "sharp",
        startedAt = DateTimeOffset.UtcNow.AddSeconds(-seconds - 5),
        endedAt = DateTimeOffset.UtcNow.AddSeconds(-5),
        drops = drops ?? new object[]
        {
            new { target = 5, fingers = 2, botTarget = 6, botFingers = 3 },
            new { target = 5, fingers = 3, botTarget = 6, botFingers = 2 },
            new { target = 5, fingers = 2, botTarget = 6, botFingers = 3 },
        },
    };

    private static string Id() => $"m-{Guid.NewGuid():N}";

    [Fact]
    public async Task A_legal_offline_win_syncs_once_with_rewards_and_stats()
    {
        var (client, _) = await _factory.PlayerAsync("Offliner");
        var id = Id();
        var res = await client.PostAsJsonAsync("/api/v1/me/offline-matches", new { matches = new[] { Match(id) } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        var result = body.GetProperty("results")[0];
        Assert.Equal("synced", result.GetProperty("status").GetString());
        Assert.True(result.GetProperty("won").GetBoolean());
        // Entry 10 + 3 hits × 50 + win 100 Round Points.
        Assert.Equal(260, result.GetProperty("rewards").EnumerateArray().Where(r => r.GetProperty("currency").GetString() == "RoundPoints").Sum(r => r.GetProperty("amount").GetInt64()));
        Assert.Equal(1, body.GetProperty("player").GetProperty("wins").GetInt32());

        var again = await (await client.PostAsJsonAsync("/api/v1/me/offline-matches", new { matches = new[] { Match(id) } })).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("duplicate", again.GetProperty("results")[0].GetProperty("status").GetString());
        Assert.Equal(1, again.GetProperty("player").GetProperty("wins").GetInt32());
    }

    [Fact]
    public async Task Illegal_or_impossible_offline_matches_are_rejected()
    {
        var (client, _) = await _factory.PlayerAsync("Cheater");
        var repeat = new object[]
        {
            new { target = 5, fingers = 2, botTarget = 6, botFingers = 3 },
            new { target = 5, fingers = 2, botTarget = 6, botFingers = 3 },
            new { target = 5, fingers = 3, botTarget = 6, botFingers = 2 },
        };
        var unfinished = new object[] { new { target = 5, fingers = 2, botTarget = 6, botFingers = 3 } };
        var sameNumber = new object[] { new { target = 5, fingers = 2, botTarget = 5, botFingers = 3 } };
        var res = await client.PostAsJsonAsync("/api/v1/me/offline-matches", new
        {
            matches = new[] { Match(Id(), repeat), Match(Id(), unfinished), Match(Id(), sameNumber), Match(Id(), seconds: 1), Match("bad id!") },
        });
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.All(body.GetProperty("results").EnumerateArray(), r => Assert.Equal("rejected", r.GetProperty("status").GetString()));
        Assert.Equal(0, body.GetProperty("player").GetProperty("wins").GetInt32());
    }
}
