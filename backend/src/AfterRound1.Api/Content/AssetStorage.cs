using System.Security.Cryptography;
using AfterRound1.Api.Domain;
using AfterRound1.Api.Infrastructure;
using AfterRound1.Api.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AfterRound1.Api.Content;

public sealed class ContentOptions
{
    public const string Section = "Content";

    /// <summary>Where uploaded files are written. Mount a persistent volume here in production.</summary>
    public string UploadsPath { get; set; } = "data/uploads";

    public long MaxUploadBytes { get; set; } = 15 * 1024 * 1024;
}

/// <summary>
/// Stores admin uploads on disk under random names and serves them from /uploads. The file type is decided from the
/// bytes (magic numbers), never from the name or the declared content type, and only images and audio are accepted
/// (no SVG or HTML, which could carry script). The files live on disk (mount a volume at <see cref="ContentOptions.UploadsPath"/>); their
/// records live in PostgreSQL (<c>uploaded_assets</c>).
/// </summary>
public sealed class AssetStorage
{
    private readonly Db _db;
    private readonly ISystemClock _clock;
    private readonly ContentOptions _options;

    public AssetStorage(Db db, ISystemClock clock, IOptions<ContentOptions> options)
    {
        _db = db;
        _clock = clock;
        _options = options.Value;
        Directory.CreateDirectory(Root);
    }

    public string Root => Path.GetFullPath(_options.UploadsPath);

    public static (string Ext, string ContentType, string Kind)? Sniff(byte[] b)
    {
        bool At(int offset, params byte[] sig) => b.Length >= offset + sig.Length && b.AsSpan(offset, sig.Length).SequenceEqual(sig);

        if (At(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) return ("png", "image/png", "image");
        if (At(0, 0xFF, 0xD8, 0xFF)) return ("jpg", "image/jpeg", "image");
        if (At(0, (byte)'G', (byte)'I', (byte)'F', (byte)'8')) return ("gif", "image/gif", "image");
        if (At(0, (byte)'R', (byte)'I', (byte)'F', (byte)'F') && At(8, (byte)'W', (byte)'E', (byte)'B', (byte)'P')) return ("webp", "image/webp", "image");
        if (At(0, (byte)'R', (byte)'I', (byte)'F', (byte)'F') && At(8, (byte)'W', (byte)'A', (byte)'V', (byte)'E')) return ("wav", "audio/wav", "audio");
        if (At(0, (byte)'O', (byte)'g', (byte)'g', (byte)'S')) return ("ogg", "audio/ogg", "audio");
        if (At(0, (byte)'I', (byte)'D', (byte)'3') || At(0, 0xFF, 0xFB) || At(0, 0xFF, 0xF3) || At(0, 0xFF, 0xF2)) return ("mp3", "audio/mpeg", "audio");
        if (At(0, 0x1A, 0x45, 0xDF, 0xA3)) return ("webm", "audio/webm", "audio");
        if (At(4, (byte)'f', (byte)'t', (byte)'y', (byte)'p') && (At(8, (byte)'M', (byte)'4', (byte)'A') || At(8, (byte)'m', (byte)'p', (byte)'4'))) return ("m4a", "audio/mp4", "audio");
        return null;
    }

    public async Task<UploadedAsset> SaveAsync(Stream content, string originalName, string uploadedBy, CancellationToken ct = default)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await content.ReadAsync(chunk, ct)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length > _options.MaxUploadBytes)
            {
                throw new ApiException("UPLOAD_TOO_LARGE", $"Files are limited to {_options.MaxUploadBytes / (1024 * 1024)} MB.", 413);
            }
        }

        var bytes = buffer.ToArray();
        var type = Sniff(bytes) ?? throw new ApiException("UPLOAD_TYPE", "Upload a PNG, JPEG, WebP or GIF image, or an MP3, OGG, WAV, WebM or M4A sound.", 415);
        var id = Ids.New("ast");
        var fileName = $"{id}.{type.Ext}";
        var path = Path.Combine(Root, fileName);
        await File.WriteAllBytesAsync(path, bytes, ct);
        var name = Path.GetFileName(originalName);
        var asset = new UploadedAsset(id, fileName, name.Length > 120 ? name[..120] : name, type.ContentType, bytes.Length, type.Kind,
            Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(), uploadedBy, _clock.UtcNow);
        try
        {
            _db.Tx(ctx => ctx.Assets.Add(asset));
        }
        catch
        {
            File.Delete(path);
            throw;
        }

        return asset;
    }

    public UploadedAsset? Find(string id) => _db.Read(ctx => ctx.Assets.AsNoTracking().FirstOrDefault(a => a.Id == id));

    public IReadOnlyList<UploadedAsset> List(string? kind) =>
        _db.Read(ctx => ctx.Assets.AsNoTracking().Where(a => kind == null || a.Kind == kind).OrderByDescending(a => a.UploadedAt).ToList());

    public void Delete(string id)
    {
        var asset = Find(id);
        if (asset is null)
        {
            return;
        }

        _db.Tx(ctx => ctx.Assets.Where(a => a.Id == id).ExecuteDelete());
        var path = Path.Combine(Root, asset.FileName);
        if (File.Exists(path))
        {
            File.Delete(path);
        }
    }
}
