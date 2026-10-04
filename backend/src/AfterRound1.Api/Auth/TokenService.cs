using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace AfterRound1.Api.Auth;

public sealed class TokenService
{
    private readonly AuthOptions _options;
    private readonly ISystemClock _clock;

    public TokenService(IOptions<AuthOptions> options, ISystemClock clock)
    {
        _options = options.Value;
        _clock = clock;
    }

    public SymmetricSecurityKey Key => new(Encoding.UTF8.GetBytes(_options.Secret));

    public string Issue(Player player)
    {
        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, player.Id),
            new Claim(ClaimTypes.NameIdentifier, player.Id),
            new Claim(ClaimTypes.Name, player.DisplayName),
            new Claim("guest", player.IsGuest ? "true" : "false"),
        };
        var token = new JwtSecurityToken(
            _options.Issuer,
            _options.Audience,
            claims,
            notBefore: _clock.UtcNow.UtcDateTime.AddMinutes(-1),
            expires: _clock.UtcNow.UtcDateTime.AddDays(_options.TokenDays),
            signingCredentials: new SigningCredentials(Key, SecurityAlgorithms.HmacSha256));
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}
