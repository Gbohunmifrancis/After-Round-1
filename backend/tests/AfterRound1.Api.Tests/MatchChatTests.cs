using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Contracts;
using AfterRound1.Api.Game;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

public sealed class MatchChatFactory : AppFactory
{
    protected override IEnumerable<KeyValuePair<string, string?>> Settings() => new Dictionary<string, string?>
    {
        ["Game:LobbyCountdownSeconds"] = "0",
        ["Game:ReconnectGraceSeconds"] = "600",
        ["MatchChat:CooldownSeconds"] = "1",
    };
}

/// <summary>Chat at the table (Game/MatchChat.cs): people only, rate limited, no links, strong words starred, never with the computer.</summary>
public class MatchChatTests : IClassFixture<MatchChatFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() } };
    private readonly MatchChatFactory _factory;

    public MatchChatTests(MatchChatFactory factory) => _factory = factory;

    /// <summary>A started 1v1 room between two people.</summary>
    private async Task<(HttpClient A, HttpClient B, string MatchId)> RoomMatch()
    {
        var (a, _) = await _factory.PlayerAsync("Chat A");
        var (b, bId) = await _factory.PlayerAsync("Chat B");
        var room = await (await a.PostAsJsonAsync("/api/v1/rooms", new { mode = "1v1", scoreTarget = 5, auction = false })).Content.ReadFromJsonAsync<JsonElement>();
        var code = room.GetProperty("code").GetString()!;
        (await b.PostAsync($"/api/v1/rooms/{code}/join", null)).EnsureSuccessStatusCode();
        _factory.Services.GetRequiredService<PresenceService>().Connected(bId);
        var start = await (await a.PostAsync($"/api/v1/rooms/{code}/start", null)).Content.ReadFromJsonAsync<JsonElement>();
        var matchId = start.GetProperty("match").GetProperty("matchId").GetString()!;
        (await b.GetAsync($"/api/v1/matches/{matchId}")).EnsureSuccessStatusCode();
        return (a, b, matchId);
    }

    private static Task<HttpResponseMessage> Say(HttpClient c, string matchId, string text) => c.PostAsJsonAsync($"/api/v1/matches/{matchId}/chat", new { text });

    private static async Task<string?> Code(HttpResponseMessage res) => (await res.Content.ReadFromJsonAsync<JsonElement>()).TryGetProperty("code", out var c) ? c.GetString() : null;

    [Fact]
    public async Task Two_people_at_the_table_chat_and_watchers_read_along()
    {
        var (a, b, matchId) = await RoomMatch();
        // The match says its chat is open, and the server lists the feature (so the apps show it only when it works).
        Assert.True((await a.GetFromJsonAsync<MatchEnvelope>($"/api/v1/matches/{matchId}", Json))!.Match.Chat);
        var me = await a.GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Contains(me.GetProperty("features").EnumerateArray(), f => f.GetString() == "match-chat");
        var sent = await Say(a, matchId, "  Oya   now!  ");
        Assert.True(sent.IsSuccessStatusCode, await sent.Content.ReadAsStringAsync());
        Assert.Equal("Oya now!", (await sent.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("text").GetString());
        (await Say(b, matchId, "You go see!")).EnsureSuccessStatusCode();

        var chat = await b.GetFromJsonAsync<JsonElement>($"/api/v1/matches/{matchId}/chat");
        Assert.True(chat.GetProperty("open").GetBoolean());
        Assert.True(chat.GetProperty("canSend").GetBoolean());
        Assert.Equal(new[] { "Oya now!", "You go see!" }, chat.GetProperty("messages").EnumerateArray().Select(m => m.GetProperty("text").GetString()).ToArray());

        // Someone watching reads the table's chat but can't write in it.
        var (watcher, _) = await _factory.PlayerAsync("Chat Watcher");
        var seen = await watcher.GetFromJsonAsync<JsonElement>($"/api/v1/matches/{matchId}/chat");
        Assert.False(seen.GetProperty("canSend").GetBoolean());
        Assert.Equal(2, seen.GetProperty("messages").GetArrayLength());
        var tried = await Say(watcher, matchId, "hello");
        Assert.Equal(HttpStatusCode.Forbidden, tried.StatusCode);
        Assert.Equal("CHAT_PLAYERS_ONLY", await Code(tried));
    }

    [Fact]
    public async Task One_message_every_few_seconds_no_links_and_strong_words_starred()
    {
        var (a, _, matchId) = await RoomMatch();
        (await Say(a, matchId, "Gbege!")).EnsureSuccessStatusCode();
        var fast = await Say(a, matchId, "again");
        Assert.Equal((HttpStatusCode)429, fast.StatusCode);
        Assert.Equal("CHAT_SLOW_DOWN", await Code(fast));

        // Refused before the cooldown is used: links, handles, phone numbers, empty and long lines.
        Assert.Equal("CHAT_NO_LINKS", await Code(await Say(a, matchId, "see www.example.com")));
        Assert.Equal("CHAT_NO_LINKS", await Code(await Say(a, matchId, "call me 08012345678")));
        Assert.Equal("CHAT_NO_LINKS", await Code(await Say(a, matchId, "follow @someone")));
        Assert.Equal("CHAT_EMPTY", await Code(await Say(a, matchId, "   ")));
        Assert.Equal("CHAT_TOO_LONG", await Code(await Say(a, matchId, new string('a', 81))));

        await Task.Delay(1100);
        var rude = await (await Say(a, matchId, "what the fuck Shitta")).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("what the **** Shitta", rude.GetProperty("text").GetString());
    }

    [Fact]
    public async Task There_is_no_chat_with_the_computer()
    {
        var (c, _) = await _factory.PlayerAsync("Solo Chatter");
        var match = (await (await c.PostAsJsonAsync("/api/v1/matches/computer", new { difficulty = "Chill", scoreTarget = 3, auction = false })).Content.ReadFromJsonAsync<MatchEnvelope>(Json))!.Match;
        Assert.False(match.Chat);
        var chat = await c.GetFromJsonAsync<JsonElement>($"/api/v1/matches/{match.MatchId}/chat");
        Assert.False(chat.GetProperty("open").GetBoolean());
        Assert.False(chat.GetProperty("canSend").GetBoolean());
        var tried = await Say(c, match.MatchId, "hello bot");
        Assert.Equal(HttpStatusCode.Conflict, tried.StatusCode);
        Assert.Equal("CHAT_CLOSED", await Code(tried));
    }
}
