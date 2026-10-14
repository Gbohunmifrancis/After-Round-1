using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using AfterRound1.Api.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AfterRound1.Api.Tests;

/// <summary>Stands in for Google: a token "google:{sub}:{email}[:unverified]" is a valid ID token for that account.</summary>
public sealed class FakeGoogleValidator : IGoogleTokenValidator
{
    public IReadOnlyList<string> ClientIds { get; } = ["web-client.apps.googleusercontent.com"];

    public Task<GoogleIdentity?> ValidateAsync(string idToken, CancellationToken ct = default)
    {
        var parts = idToken.Split(':');
        return Task.FromResult(parts is ["google", var sub, var email, ..] ? new GoogleIdentity(sub, email, parts.Length < 4, "Ada Obi") : null);
    }
}

public sealed class GoogleFactory : AppFactory
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        base.ConfigureWebHost(builder);
        builder.ConfigureTestServices(s => s.AddSingleton<IGoogleTokenValidator, FakeGoogleValidator>());
    }
}

public class GoogleSignInTests : IClassFixture<GoogleFactory>
{
    private readonly GoogleFactory _factory;

    public GoogleSignInTests(GoogleFactory factory) => _factory = factory;

    private static string Unique(string prefix) => $"{prefix}{Guid.NewGuid():N}"[..14];

    [Fact]
    public async Task New_google_account_asks_for_a_username_then_signs_up_and_back_in()
    {
        var client = _factory.CreateClient();
        var sub = Unique("g");
        var email = $"{sub}@gmail.test";
        var providers = await client.GetFromJsonAsync<JsonElement>("/api/v1/auth/providers");
        Assert.Equal("web-client.apps.googleusercontent.com", providers.GetProperty("google").GetProperty("webClientId").GetString());

        var first = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = $"google:{sub}:{email}" });
        Assert.Equal((HttpStatusCode)428, first.StatusCode);
        var details = await first.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("GOOGLE_DETAILS_REQUIRED", details.GetProperty("code").GetString());
        Assert.Equal(email, details.GetProperty("email").GetString());
        Assert.False(string.IsNullOrEmpty(details.GetProperty("suggestedUsername").GetString()));

        var username = Unique("ada");
        var signup = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = $"google:{sub}:{email}", username, acceptTerms = true });
        Assert.Equal(HttpStatusCode.OK, signup.StatusCode);
        var body = await signup.Content.ReadFromJsonAsync<JsonElement>();
        var id = body.GetProperty("player").GetProperty("id").GetString();
        Assert.Equal(username, body.GetProperty("player").GetProperty("username").GetString());
        Assert.Equal("Ada Obi", body.GetProperty("player").GetProperty("displayName").GetString());

        // Next time the token alone signs in; no password exists, so email + password sign-in fails.
        var again = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = $"google:{sub}:{email}" });
        Assert.Equal(id, (await again.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("player").GetProperty("id").GetString());
        var password = await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = "anything-goes" });
        Assert.Equal(HttpStatusCode.Unauthorized, password.StatusCode);
    }

    [Fact]
    public async Task Google_links_an_existing_email_account_and_rejects_bad_tokens()
    {
        var username = Unique("link");
        var email = $"{username}@test.local";
        var (_, session) = await _factory.RegisterAsync("Linker", username, email);
        var client = _factory.CreateClient();

        var linked = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = $"google:{Unique("s")}:{email.ToUpperInvariant()}" });
        Assert.Equal(HttpStatusCode.OK, linked.StatusCode);
        Assert.Equal(session.GetProperty("player").GetProperty("id").GetString(),
            (await linked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("player").GetProperty("id").GetString());
        // Nobody had proved that address was theirs: whoever set the password (it could be someone who signed up with the victim's
        // email first) loses it, and their sessions end.
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsJsonAsync("/api/v1/auth/login", new { email, password = AppFactory.Password })).StatusCode);
        var oldRefresh = await client.PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = session.GetProperty("refreshToken").GetString() });
        Assert.Equal(HttpStatusCode.Unauthorized, oldRefresh.StatusCode);

        var bad = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = "forged" });
        Assert.Equal("GOOGLE_TOKEN_INVALID", await TestAuth.CodeOf(bad));
        var unverified = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = $"google:{Unique("u")}:x{email}:unverified" });
        Assert.Equal("GOOGLE_EMAIL_UNVERIFIED", await TestAuth.CodeOf(unverified));
        var admin = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = $"google:{Unique("a")}:{AppFactory.AdminEmail}" });
        Assert.Equal("ADMIN_PASSWORD_ONLY", await TestAuth.CodeOf(admin));
    }

    [Fact]
    public async Task Google_sign_up_from_a_guest_keeps_the_guest()
    {
        var anonymous = _factory.CreateClient();
        var guest = await (await anonymous.PostAsJsonAsync("/api/v1/auth/guest", new { displayName = "Guesty" })).Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer", guest.GetProperty("accessToken").GetString());
        var sub = Unique("gg");
        var res = await client.PostAsJsonAsync("/api/v1/auth/google", new { credential = $"google:{sub}:{sub}@gmail.test", username = Unique("gst"), acceptTerms = true });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(guest.GetProperty("player").GetProperty("id").GetString(), body.GetProperty("player").GetProperty("id").GetString());
        Assert.Equal("player", body.GetProperty("account").GetProperty("role").GetString());
    }
}
