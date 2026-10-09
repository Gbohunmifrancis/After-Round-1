using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Email;

/// <summary>
/// Resend over its HTTPS API (POST /emails), for hosts that block outbound SMTP (Railway Hobby, many PaaS free tiers). Chosen over SMTP
/// when <c>RESEND_API_KEY</c> (or <c>Email:Resend:ApiKey</c>) is set. The outbox row id is sent as the Idempotency-Key, so a retry after a
/// timeout never sends the same email twice. A key restricted to "sending access" is enough.
/// </summary>
public sealed class ResendEmailTransport(HttpClient http, IOptions<EmailOptions> options, ILogger<ResendEmailTransport> log) : IEmailTransport
{
    private readonly EmailOptions _options = options.Value;

    public string Name => "resend";

    public async Task<string?> SendAsync(OutgoingEmail email, CancellationToken ct)
    {
        var to = string.IsNullOrWhiteSpace(email.ToName) ? email.To : $"{email.ToName.Replace("\"", "")} <{email.To}>";
        var body = new ResendEmail(
            _options.From,
            [to],
            email.Subject,
            email.Html,
            email.Text,
            string.IsNullOrWhiteSpace(_options.ReplyTo) ? null : _options.ReplyTo,
            email.Headers.Count > 0 ? email.Headers : null);

        using var request = new HttpRequestMessage(HttpMethod.Post, _options.Resend.BaseUrl.TrimEnd('/') + "/emails")
        {
            Content = JsonContent.Create(body),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.Resend.ApiKey);
        request.Headers.Add("Idempotency-Key", email.Id);

        using var response = await http.SendAsync(request, ct);
        if (response.IsSuccessStatusCode)
        {
            var sent = await response.Content.ReadFromJsonAsync<ResendSent>(ct);
            return sent?.Id;
        }

        var detail = await response.Content.ReadAsStringAsync(ct);
        var status = (int)response.StatusCode;
        // 400/422: the message itself is invalid (bad address, bad header): retrying can't help. 401/403 (key or unverified sender
        // domain) and 429/5xx are fixable or transient, so they are retried with the outbox's backoff.
        if (response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity)
        {
            throw new PermanentEmailException($"Resend {status}: {detail}");
        }

        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            log.LogError("Resend refused the email ({Status}): {Detail}. Check RESEND_API_KEY and that the EMAIL_FROM domain is verified in Resend.", status, detail);
        }

        throw new HttpRequestException($"Resend {status}: {detail}", null, response.StatusCode);
    }

    private sealed record ResendEmail(
        [property: JsonPropertyName("from")] string From,
        [property: JsonPropertyName("to")] string[] To,
        [property: JsonPropertyName("subject")] string Subject,
        [property: JsonPropertyName("html")] string Html,
        [property: JsonPropertyName("text")] string Text,
        [property: JsonPropertyName("reply_to"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ReplyTo,
        [property: JsonPropertyName("headers"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyDictionary<string, string>? Headers);

    private sealed record ResendSent([property: JsonPropertyName("id")] string? Id);
}
