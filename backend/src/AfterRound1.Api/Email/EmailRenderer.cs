using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace AfterRound1.Api.Email;

/// <summary>What one email says, before placeholders are filled in (a template, or a template with an admin's edits, or a campaign).</summary>
public sealed record EmailContent(
    string Subject,
    string Preheader,
    string Heading,
    string Body,
    string? ButtonLabel = null,
    string? ButtonUrl = null,
    string? ImageUrl = null,
    bool HasCode = false);

public sealed record RenderedEmail(string Subject, string Html, string Text);

/// <summary>
/// Turns <see cref="EmailContent"/> into the branded HTML email and its plain-text alternative. Email-client safe: one 600 px table
/// layout, inline styles (a small &lt;style&gt; block only adds mobile padding), hosted images from the web app, bulletproof buttons,
/// web-safe font fallbacks behind Luckiest Guy / Lilita One / Nunito, and a dark design that declares itself so clients don't invert it.
/// </summary>
public sealed partial class EmailRenderer
{
    public const string Navy = "#0a0e22";
    public const string NavySoft = "#141a3a";
    public const string NavyLine = "#2a3266";
    public const string Gold = "#f6c744";
    public const string Green = "#2ed38f";
    public const string GreenDark = "#0e9f6e";
    public const string Coral = "#f05d4e";
    public const string Cream = "#fff4dc";
    public const string Text = "#e8ebff";
    public const string Muted = "#9aa3c7";

    private const string HeadingFont = "'Luckiest Guy','Lilita One','Arial Black','Arial Bold',Gadget,Impact,sans-serif";
    private const string BodyFont = "'Nunito','Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

    private readonly string _web;
    private readonly string _api;

    public EmailRenderer(string webOrigin, string apiOrigin)
    {
        _web = webOrigin.TrimEnd('/');
        _api = apiOrigin.TrimEnd('/');
    }

    public string WebOrigin => _web;

    public string ApiOrigin => _api;

    /// <summary>
    /// Fills placeholders (values are HTML-escaped; names in <paramref name="markdownVars"/> are inserted as markdown, e.g. a campaign
    /// body) and renders both parts. <paramref name="footer"/> explains why the email was sent; marketing mail adds the unsubscribe link.
    /// </summary>
    public RenderedEmail Render(EmailContent content, IReadOnlyDictionary<string, string> vars, string? unsubscribeUrl = null, string? preferencesUrl = null,
        IReadOnlySet<string>? markdownVars = null)
    {
        string Plain(string s) => Fill(s, vars, markdownVars, escape: false).Trim();
        var subject = OneLine(Plain(content.Subject));
        var preheader = OneLine(Plain(content.Preheader));
        var heading = OneLine(Plain(content.Heading));
        var bodyMd = Fill(content.Body, vars, markdownVars, escape: false);
        var buttonLabel = content.ButtonLabel is { } bl ? OneLine(Plain(bl)) : null;
        var buttonUrl = content.ButtonUrl is { } bu ? Plain(bu) : null;
        if (string.IsNullOrWhiteSpace(buttonLabel) || !IsSafeUrl(buttonUrl))
        {
            buttonLabel = null;
            buttonUrl = null;
        }

        var code = vars.GetValueOrDefault("code");
        var minutes = vars.GetValueOrDefault("minutes");
        var image = content.ImageUrl is { Length: > 0 } img ? Absolute(img) : null;
        var html = Html(subject, preheader, heading, bodyMd, content.HasCode ? code : null, minutes, buttonLabel, buttonUrl, image, unsubscribeUrl, preferencesUrl);
        var text = PlainText(heading, bodyMd, content.HasCode ? code : null, minutes, buttonLabel, buttonUrl, unsubscribeUrl);
        return new RenderedEmail(subject.Length > 0 ? subject : heading, html, text);
    }

    /// <summary>An uploaded (/uploads/…) or built-in (/assets/…) path made absolute; absolute https URLs pass through.</summary>
    public string? Absolute(string url)
    {
        if (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
        {
            return url;
        }

        if (url.StartsWith("/uploads/", StringComparison.Ordinal))
        {
            return _api + url;
        }

        return url.StartsWith('/') && !url.StartsWith("//", StringComparison.Ordinal) ? _web + url : null;
    }

    // ---- placeholders ------------------------------------------------------------------------------------------------------------

    [GeneratedRegex(@"\{([a-zA-Z][a-zA-Z0-9]*)\}")]
    private static partial Regex Placeholder();

    /// <summary>Replaces {name} placeholders. Unknown ones stay as typed (so a preview shows the mistake). "{code}" alone on a line is kept for the code box.</summary>
    private static string Fill(string template, IReadOnlyDictionary<string, string> vars, IReadOnlySet<string>? markdownVars, bool escape)
    {
        var lines = template.Replace("\r\n", "\n").Split('\n');
        for (var i = 0; i < lines.Length; i++)
        {
            if (lines[i].Trim() == "{code}")
            {
                lines[i] = CodeMarker;
                continue;
            }

            lines[i] = Placeholder().Replace(lines[i], m =>
            {
                var name = m.Groups[1].Value;
                if (!vars.TryGetValue(name, out var value))
                {
                    return m.Value;
                }

                if (markdownVars?.Contains(name) == true)
                {
                    return value;
                }

                // Values are data, never markdown: neutralise the characters the markdown below would read.
                return escape ? WebUtility.HtmlEncode(value) : value.Replace("*", "∗").Replace("[", "⟦").Replace("]", "⟧");
            });
        }

        return string.Join('\n', lines);
    }

    private const string CodeMarker = "\u0001CODE\u0001";

    private static string OneLine(string s) => Regex.Replace(s, @"\s+", " ").Trim();

    private static bool IsSafeUrl(string? url) =>
        url is not null && (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || url.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase));

    // ---- markdown ----------------------------------------------------------------------------------------------------------------

    [GeneratedRegex(@"\*\*(.+?)\*\*")]
    private static partial Regex Bold();

    [GeneratedRegex(@"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])")]
    private static partial Regex Italic();

    [GeneratedRegex(@"\[([^\]\n]+)\]\(([^)\s]+)\)")]
    private static partial Regex Link();

    private static IEnumerable<string> Blocks(string md) =>
        Regex.Split(md.Replace("\r\n", "\n").Replace(CodeMarker, $"\n\n{CodeMarker}\n\n").Trim(), @"\n\s*\n").Select(b => b.Trim('\n')).Where(b => b.Trim().Length > 0);

    private static string Inline(string text)
    {
        var s = WebUtility.HtmlEncode(text);
        s = Link().Replace(s, m =>
        {
            var url = WebUtility.HtmlDecode(m.Groups[2].Value);
            return IsSafeUrl(url)
                ? $"<a href=\"{WebUtility.HtmlEncode(url)}\" style=\"color:{Green};font-weight:800;text-decoration:underline;\" target=\"_blank\">{m.Groups[1].Value}</a>"
                : m.Groups[1].Value;
        });
        s = Bold().Replace(s, $"<strong style=\"color:#ffffff;font-weight:800;\">$1</strong>");
        s = Italic().Replace(s, "<em>$1</em>");
        return s.Replace("\n", "<br>");
    }

    private static string InlineText(string text)
    {
        var s = Link().Replace(text, m => IsSafeUrl(m.Groups[2].Value) ? $"{m.Groups[1].Value} ({m.Groups[2].Value})" : m.Groups[1].Value);
        s = Bold().Replace(s, "$1");
        return Italic().Replace(s, "$1");
    }

    private string BodyHtml(string md, string? code, string? minutes)
    {
        var sb = new StringBuilder();
        var codeShown = false;
        foreach (var block in Blocks(md))
        {
            var lines = block.Split('\n');
            if (block.Trim() == CodeMarker)
            {
                if (code is not null)
                {
                    sb.Append(CodeBox(code, minutes));
                    codeShown = true;
                }

                continue;
            }

            if (lines.All(l => l.TrimStart().StartsWith("- ", StringComparison.Ordinal)))
            {
                sb.Append("<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:0 0 18px 0;\">");
                foreach (var l in lines)
                {
                    sb.Append($"<tr><td valign=\"top\" style=\"padding:0 10px 8px 2px;font-family:{BodyFont};font-size:16px;line-height:1.5;color:{Gold};\">&#9679;</td>")
                      .Append($"<td valign=\"top\" style=\"padding:0 0 8px 0;font-family:{BodyFont};font-size:16px;line-height:1.5;color:{Text};\">{Inline(l.TrimStart()[2..])}</td></tr>");
                }

                sb.Append("</table>");
                continue;
            }

            if (lines[0].StartsWith("## ", StringComparison.Ordinal))
            {
                sb.Append($"<h2 style=\"margin:8px 0 10px 0;font-family:{HeadingFont};font-size:22px;line-height:1.2;font-weight:normal;color:{Gold};letter-spacing:0.5px;\">{Inline(lines[0][3..])}</h2>");
                if (lines.Length > 1)
                {
                    sb.Append(Paragraph(string.Join('\n', lines.Skip(1))));
                }

                continue;
            }

            sb.Append(Paragraph(block.Replace(CodeMarker, code ?? "")));
        }

        if (code is not null && !codeShown)
        {
            sb.Append(CodeBox(code, minutes));
        }

        return sb.ToString();
    }

    private static string Paragraph(string text) =>
        $"<p style=\"margin:0 0 18px 0;font-family:{BodyFont};font-size:16px;line-height:1.6;color:{Text};\">{Inline(text)}</p>";

    private static string CodeBox(string code, string? minutes)
    {
        var spaced = WebUtility.HtmlEncode(code);
        var expiry = minutes is null ? "Single use" : $"Expires in {WebUtility.HtmlEncode(minutes)} minutes &middot; single use";
        return $"""
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 22px 0;">
              <tr><td align="center" bgcolor="{Navy}" style="background-color:{Navy};border:2px dashed {Gold};border-radius:18px;padding:18px 12px 14px 12px;">
                <div style="font-family:{BodyFont};font-size:11px;font-weight:800;letter-spacing:3px;text-transform:uppercase;color:{Muted};margin:0 0 6px 0;">Your code</div>
                <div style="font-family:'Lilita One','Arial Black','Courier New',monospace;font-size:40px;line-height:1.1;font-weight:900;letter-spacing:10px;color:{Gold};mso-line-height-rule:exactly;">{spaced}</div>
                <div style="font-family:{BodyFont};font-size:12px;font-weight:700;color:{Muted};margin:8px 0 0 0;">{expiry}</div>
              </td></tr>
            </table>
            """;
    }

    private static string Button(string label, string url) => $"""
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:6px auto 8px auto;">
          <tr><td align="center" bgcolor="{Green}" style="background-color:{Green};border-radius:16px;border-bottom:4px solid {GreenDark};">
            <a href="{WebUtility.HtmlEncode(url)}" target="_blank" style="display:inline-block;padding:15px 34px;font-family:{BodyFont};font-size:17px;font-weight:900;line-height:1.2;color:{Navy};text-decoration:none;border-radius:16px;">{WebUtility.HtmlEncode(label)} &rarr;</a>
          </td></tr>
        </table>
        """;

    private static string Kente()
    {
        // The game's kente strip: gold, green, coral and cream blocks.
        var colors = new[] { Gold, Green, Coral, Cream, Gold, Green, Coral, Gold, Green, Cream, Coral, Gold, Green, Coral, Cream, Gold };
        var sb = new StringBuilder("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>");
        foreach (var c in colors)
        {
            sb.Append($"<td height=\"8\" bgcolor=\"{c}\" style=\"height:8px;line-height:8px;font-size:0;background-color:{c};\">&nbsp;</td>");
        }

        return sb.Append("</tr></table>").ToString();
    }

    private string Html(string subject, string preheader, string heading, string bodyMd, string? code, string? minutes, string? buttonLabel, string? buttonUrl,
        string? image, string? unsubscribeUrl, string? preferencesUrl)
    {
        var logo = $"{_web}/email/logo.png";
        var icon = $"{_web}/icons/icon-192.png";
        Func<string?, string?> e = WebUtility.HtmlEncode;
        var imageRow = image is null ? "" : $"""
            <tr><td style="padding:0 0 22px 0;"><img src="{e(image)}" width="536" alt="" style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:16px;"></td></tr>
            """;
        var buttonRow = buttonLabel is null ? "" : $"<tr><td align=\"center\" style=\"padding:4px 0 6px 0;\">{Button(buttonLabel, buttonUrl!)}</td></tr>";
        var why = unsubscribeUrl is null
            ? "You're getting this because of activity on your After Round 1 account. Account emails like this one are always sent."
            : $"You're getting this because you asked for news about After Round 1. <a href=\"{e(unsubscribeUrl)}\" style=\"color:{Green};font-weight:800;\">Unsubscribe</a>"
              + (preferencesUrl is null ? "" : $" &middot; <a href=\"{e(preferencesUrl)}\" style=\"color:{Muted};\">Email preferences</a>");
        return $$"""
            <!DOCTYPE html>
            <html lang="en" xmlns="http://www.w3.org/1999/xhtml">
            <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <meta http-equiv="X-UA-Compatible" content="IE=edge">
            <meta name="color-scheme" content="dark light">
            <meta name="supported-color-schemes" content="dark light">
            <meta name="x-apple-disable-message-reformatting">
            <title>{{e(subject)}}</title>
            <link href="https://fonts.googleapis.com/css2?family=Luckiest+Guy&family=Lilita+One&family=Nunito:wght@600;800;900&display=swap" rel="stylesheet">
            <style>
              :root { color-scheme: dark light; supported-color-schemes: dark light; }
              body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
              table, td { mso-table-lspace:0pt; mso-table-rspace:0pt; border-collapse:collapse; }
              img { -ms-interpolation-mode:bicubic; }
              a { text-decoration:none; }
              @media only screen and (max-width:620px) {
                .ar1-pad { padding-left:20px !important; padding-right:20px !important; }
                .ar1-h1 { font-size:30px !important; }
                .ar1-outer { padding:12px 8px !important; }
              }
            </style>
            </head>
            <body bgcolor="{{Navy}}" style="margin:0;padding:0;background-color:{{Navy}};">
            <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">{{e(preheader)}}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{{Navy}}" style="background-color:{{Navy}};">
              <tr><td align="center" class="ar1-outer" style="padding:24px 12px;">
                <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
                  <tr><td align="center" style="padding:6px 0 18px 0;">
                    <a href="{{e(_web)}}" target="_blank"><img src="{{e(logo)}}" width="220" alt="AFTER ROUND 1" style="display:block;width:220px;max-width:70%;height:auto;border:0;font-family:{{HeadingFont}};font-size:30px;color:{{Gold}};"></a>
                  </td></tr>
                  <tr><td bgcolor="{{NavySoft}}" style="background-color:{{NavySoft}};border-radius:22px;border:1px solid {{NavyLine}};overflow:hidden;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr><td style="border-radius:22px 22px 0 0;overflow:hidden;">{{Kente()}}</td></tr>
                      <tr><td class="ar1-pad" style="padding:30px 32px 10px 32px;">
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                          <tr><td style="padding:0 0 18px 0;">
                            <h1 class="ar1-h1" style="margin:0;font-family:{{HeadingFont}};font-size:34px;line-height:1.15;font-weight:normal;letter-spacing:0.5px;color:{{Gold}};text-shadow:0 3px 0 #7a4b12;">{{e(heading)}}</h1>
                          </td></tr>
                          {{imageRow}}
                          <tr><td>{{BodyHtml(bodyMd, code, minutes)}}</td></tr>
                          {{buttonRow}}
                        </table>
                      </td></tr>
                      <tr><td class="ar1-pad" style="padding:8px 32px 26px 32px;">
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid {{NavyLine}};">
                          <tr>
                            <td width="44" valign="middle" style="padding:16px 12px 0 0;"><img src="{{e(icon)}}" width="40" height="40" alt="" style="display:block;width:40px;height:40px;border:0;border-radius:10px;"></td>
                            <td valign="middle" style="padding:16px 0 0 0;font-family:{{BodyFont}};font-size:13px;line-height:1.45;color:{{Muted}};">
                              <span style="font-family:{{HeadingFont}};font-size:15px;color:{{Cream}};letter-spacing:0.5px;">After Round 1</span><br>Same games. Bigger vibes.
                            </td>
                          </tr>
                        </table>
                      </td></tr>
                    </table>
                  </td></tr>
                  <tr><td align="center" class="ar1-pad" style="padding:18px 24px 6px 24px;font-family:{{BodyFont}};font-size:12px;line-height:1.6;color:{{Muted}};">
                    {{why}}<br>
                    <a href="{{e(_web)}}/privacy" style="color:{{Muted}};text-decoration:underline;">Privacy</a> &middot; <a href="{{e(_web)}}/terms" style="color:{{Muted}};text-decoration:underline;">Terms</a> &middot; Lagos, Nigeria
                  </td></tr>
                </table>
              </td></tr>
            </table>
            </body>
            </html>
            """;
    }

    private static string PlainText(string heading, string bodyMd, string? code, string? minutes, string? buttonLabel, string? buttonUrl, string? unsubscribeUrl)
    {
        var sb = new StringBuilder();
        sb.AppendLine("AFTER ROUND 1").AppendLine().AppendLine(heading).AppendLine(new string('=', Math.Min(60, Math.Max(4, heading.Length)))).AppendLine();
        var codeShown = false;
        foreach (var block in Blocks(bodyMd))
        {
            if (block.Trim() == CodeMarker)
            {
                if (code is not null)
                {
                    sb.AppendLine($"    Your code: {code}").AppendLine(minutes is null ? "    (single use)" : $"    (expires in {minutes} minutes, single use)").AppendLine();
                    codeShown = true;
                }

                continue;
            }

            var lines = block.Split('\n').Select(l => l.StartsWith("## ", StringComparison.Ordinal) ? l[3..].ToUpperInvariant() : l.TrimStart().StartsWith("- ", StringComparison.Ordinal) ? "  * " + l.TrimStart()[2..] : l);
            sb.AppendLine(InlineText(string.Join('\n', lines)).Replace(CodeMarker, code ?? "")).AppendLine();
        }

        if (code is not null && !codeShown)
        {
            sb.AppendLine($"    Your code: {code}").AppendLine().AppendLine();
        }

        if (buttonLabel is not null)
        {
            sb.AppendLine($"{buttonLabel}: {buttonUrl}").AppendLine();
        }

        sb.AppendLine("--").AppendLine("After Round 1 - Same games. Bigger vibes.");
        if (unsubscribeUrl is not null)
        {
            sb.AppendLine($"Unsubscribe from feature updates: {unsubscribeUrl}");
        }

        return sb.ToString();
    }
}
