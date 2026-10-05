using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Payments;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit.Abstractions;

namespace AfterRound1.Api.Tests;

/// <summary>
/// Talks to the real Bachs sandbox. Runs only when BACHS_SANDBOX_SMOKE=1 and BACHS_API_KEY holds an <c>sk_sandbox_</c> key
/// (see .github/workflows/bachs-sandbox-smoke.yml); otherwise it returns immediately, so a normal <c>dotnet test</c> never hits the network.
/// Run locally: <c>BACHS_SANDBOX_SMOKE=1 BACHS_API_KEY=sk_sandbox_... dotnet test --filter Category=BachsSandbox</c>.
/// </summary>
[Trait("Category", "BachsSandbox")]
public class BachsSandboxSmokeTests
{
    private readonly ITestOutputHelper _output;

    public BachsSandboxSmokeTests(ITestOutputHelper output)
    {
        _output = output;
    }

    [Fact]
    public async Task Creates_and_reads_back_a_real_sandbox_checkout()
    {
        var key = Environment.GetEnvironmentVariable("BACHS_API_KEY")?.Trim();
        if (Environment.GetEnvironmentVariable("BACHS_SANDBOX_SMOKE") != "1" || string.IsNullOrEmpty(key))
        {
            _output.WriteLine("Skipped: set BACHS_SANDBOX_SMOKE=1 and BACHS_API_KEY to run the Bachs sandbox smoke test.");
            return;
        }

        Assert.True(key.StartsWith("sk_sandbox_", StringComparison.Ordinal), "The smoke test only runs against the sandbox; BACHS_API_KEY must be an sk_sandbox_ key.");

        var options = new BachsOptions { ApiKey = key, BaseUrl = Environment.GetEnvironmentVariable("BACHS_BASE_URL"), MaxAttempts = 3, RequestTimeoutSeconds = 30 };
        Assert.Equal(BachsOptions.SandboxBaseUrl, BachsOptions.ResolveBaseUrl(key, null));
        using var http = new HttpClient();
        var client = new HttpBachsClient(http, Options.Create(options), NullLogger<HttpBachsClient>.Instance);

        var reference = $"smoke_{Environment.GetEnvironmentVariable("GITHUB_RUN_ID") ?? "local"}_{Guid.NewGuid():N}";
        reference = reference[..Math.Min(reference.Length, 128)];
        var created = await client.CreateCheckoutSessionAsync(new CheckoutSessionRequest
        {
            Pricing = new CheckoutPricing("NGN", "1500.00"),
            SuccessUrl = "https://example.com/checkout/return",
            CancelUrl = "https://example.com/checkout/cancel",
            Reference = reference,
            Metadata = new Dictionary<string, string> { ["source"] = "after-round-1-ci-smoke" },
            ExpiresInMinutes = 5,
        }, "smoke_" + reference);

        _output.WriteLine($"checkout_id={created.CheckoutId} status={created.Status} expires_at={created.ExpiresAt:O}");
        Assert.False(string.IsNullOrWhiteSpace(created.CheckoutId));
        Assert.True(Uri.TryCreate(created.CheckoutUrl, UriKind.Absolute, out var url) && url.Scheme == Uri.UriSchemeHttps, $"checkout_url was '{created.CheckoutUrl}'");
        Assert.Equal("open", created.Status);

        var fetched = await client.GetCheckoutSessionAsync(created.CheckoutId);
        Assert.Equal(created.CheckoutId, fetched.CheckoutId);
        Assert.Equal("open", fetched.Status);
        Assert.Equal(reference, fetched.Reference);
        Assert.Equal("NGN", fetched.Currency?.ToUpperInvariant());
    }
}
