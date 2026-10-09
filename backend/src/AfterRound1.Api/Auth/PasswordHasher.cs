using System.Security.Cryptography;

namespace AfterRound1.Api.Auth;

/// <summary>PBKDF2-HMAC-SHA256 with a per-password salt. Format: <c>v1$iterations$saltB64$hashB64</c>.</summary>
public static class PasswordHasher
{
    /// <summary>Raise this to strengthen new hashes; existing ones are upgraded the next time their owner signs in (<see cref="NeedsRehash"/>).</summary>
    public const int ProductionIterations = 600_000;

    /// <summary>Rounds for new hashes. Always <see cref="ProductionIterations"/> outside Development (tests lower it to stay fast).</summary>
    public static int Iterations { get; set; } = ProductionIterations;
    private const int SaltBytes = 16;
    private const int HashBytes = 32;

    public static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, HashBytes);
        return $"v1${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    public static bool Verify(string password, string stored)
    {
        var parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != "v1" || !int.TryParse(parts[1], out var iterations))
        {
            return false;
        }

        var salt = Convert.FromBase64String(parts[2]);
        var expected = Convert.FromBase64String(parts[3]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }

    /// <summary>True when the stored hash uses older parameters than <see cref="Hash"/> would.</summary>
    public static bool NeedsRehash(string stored)
    {
        var parts = stored.Split('$');
        return parts.Length != 4 || parts[0] != "v1" || !int.TryParse(parts[1], out var iterations) || iterations < Iterations
               || Convert.FromBase64String(parts[3]).Length != HashBytes;
    }
}
