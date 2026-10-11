using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit.Abstractions;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Talks to Vatar's real API with the sandbox secret. Runs only when VATAR_SANDBOX_SMOKE=1 and VATAR_TEST_SECRET holds a vtr_test_ key;
/// otherwise it returns at once, so a normal <c>dotnet test</c> never hits the network.
/// Run locally: <c>VATAR_SANDBOX_SMOKE=1 VATAR_TEST_SECRET=vtr_test_... dotnet test --filter Category=VatarSandbox</c>.
/// (A real session token only exists inside Lagos Life's sandbox frame, so sign-in and purchases are tested end to end there.)
/// </summary>
[Trait("Category", "VatarSandbox")]
public class VatarSandboxSmokeTests
{
    private readonly ITestOutputHelper _output;

    public VatarSandboxSmokeTests(ITestOutputHelper output) => _output = output;

    private sealed class Http : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new() { Timeout = TimeSpan.FromSeconds(20) };
    }

    private static VatarClient Client(string? testSecret) =>
        new(Options.Create(new VatarOptions { TestSecret = testSecret }), new Http(), NullLogger<VatarClient>.Instance);

    [Fact]
    public async Task The_sandbox_secret_is_accepted_and_errors_map_to_our_codes()
    {
        var secret = Environment.GetEnvironmentVariable("VATAR_TEST_SECRET")?.Trim();
        if (Environment.GetEnvironmentVariable("VATAR_SANDBOX_SMOKE") != "1" || string.IsNullOrEmpty(secret))
        {
            _output.WriteLine("Skipped: set VATAR_SANDBOX_SMOKE=1 and VATAR_TEST_SECRET to run the Vatar sandbox smoke test.");
            return;
        }

        Assert.StartsWith("vtr_test_", secret);
        var vatar = Client(secret);

        // A forged session: Vatar answers invalid_token (not bad_secret), so the secret is good and the player is told to reopen.
        var forged = await Assert.ThrowsAsync<ApiException>(() => vatar.VerifySessionAsync("vtr1.forged.session"));
        Assert.Equal(("VATAR_SESSION_INVALID", 401), (forged.Code, forged.Status));

        // Unknown purchases read as "not paid yet", and can't be delivered.
        Assert.Null(await vatar.GetPurchaseAsync(VatarMode.Test, $"pur_{Guid.NewGuid():N}"));
        Assert.False(await vatar.DeliverAsync(VatarMode.Test, $"pur_{Guid.NewGuid():N}"));

        // A wrong secret is our problem, not the player's: 503, never "who are you".
        var wrong = await Assert.ThrowsAsync<ApiException>(() => Client("vtr_test_wrong").VerifySessionAsync("vtr1.forged.session"));
        Assert.Equal(("VATAR_UNAVAILABLE", 503), (wrong.Code, wrong.Status));

        // No live secret yet: live-mode calls are refused locally.
        var off = await Assert.ThrowsAsync<ApiException>(() => vatar.GetPurchaseAsync(VatarMode.Live, "pur_x"));
        Assert.Equal("VATAR_DISABLED", off.Code);
    }
}
