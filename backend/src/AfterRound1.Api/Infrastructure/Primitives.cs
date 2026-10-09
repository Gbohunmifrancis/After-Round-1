using System.Security.Cryptography;

namespace AfterRound1.Api.Infrastructure;

public interface ISystemClock
{
    DateTimeOffset UtcNow { get; }
}

public sealed class SystemClock : ISystemClock
{
    public DateTimeOffset UtcNow => DateTimeOffset.UtcNow;
}

public static class Ids
{
    private const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    public static string New(string prefix) => $"{prefix}_{Guid.NewGuid():N}"[..(prefix.Length + 1 + 20)];

    public static string RoomCode(int length = 6)
    {
        Span<byte> bytes = stackalloc byte[length];
        RandomNumberGenerator.Fill(bytes);
        var chars = new char[length];
        for (var i = 0; i < length; i++)
        {
            chars[i] = Alphabet[bytes[i] % Alphabet.Length];
        }

        return new string(chars);
    }

    public static string Token(int bytes = 24) => Convert.ToBase64String(RandomNumberGenerator.GetBytes(bytes)).Replace('+', '-').Replace('/', '_').TrimEnd('=');
}

/// <summary>Problem-details style error carrying a stable code.</summary>
public sealed class ApiException : Exception
{
    public string Code { get; }
    public int Status { get; }

    public ApiException(string code, string message, int status = 400) : base(message)
    {
        Code = code;
        Status = status;
    }

    /// <summary>Extra fields added to the problem body (e.g. retryAfterSeconds, suspendedUntil).</summary>
    public Dictionary<string, object?> Extensions { get; } = new();

    /// <summary>Adds a field to the problem body. <c>retryAfterSeconds</c> also sets the Retry-After header.</summary>
    public ApiException With(string name, object? value)
    {
        Extensions[name] = value;
        return this;
    }

    public static ApiException NotFound(string what) => new("NOT_FOUND", $"{what} not found.", 404);
    public static ApiException BadRequest(string code, string message) => new(code, message, 400);
    public static ApiException Forbidden(string message = "Not allowed.") => new("FORBIDDEN", message, 403);
}
