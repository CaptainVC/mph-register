using System.Collections.Concurrent;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Primitives;

namespace MPHRegister.Api.Hosting;

/// <summary>
/// Serves the screens (app/src/frontend), putting each page and stylesheet together from its parts once in memory:
/// <c>&lt;!-- include views/entry.html --&gt;</c> in HTML and <c>@import url("...");</c> in CSS are inlined so browsers
/// load the app in a single round trip without an import waterfall.
/// </summary>
public sealed partial class PageFileProvider(IFileProvider files) : IFileProvider
{
    private const int MaxDepth = 4;
    private readonly ConcurrentDictionary<string, IFileInfo> pages = new(StringComparer.Ordinal);

    public IFileInfo GetFileInfo(string subpath)
    {
        ArgumentNullException.ThrowIfNull(subpath);
        var file = files.GetFileInfo(subpath);
        if (!file.Exists || file.IsDirectory) return file;
        if (subpath.EndsWith(".html", StringComparison.OrdinalIgnoreCase))
            return pages.GetOrAdd(subpath, path => new PageFile(file.Name, Encoding.UTF8.GetBytes(ComposeHtml(file, path, 0)), file.LastModified));
        if (subpath.EndsWith(".css", StringComparison.OrdinalIgnoreCase))
            return pages.GetOrAdd(subpath, path => new PageFile(file.Name, Encoding.UTF8.GetBytes(ComposeCss(file, path, DirectoryOf(path), 0)), file.LastModified));
        return file;
    }

    public IDirectoryContents GetDirectoryContents(string subpath) => files.GetDirectoryContents(subpath);

    public IChangeToken Watch(string filter) => files.Watch(filter);

    private string ComposeHtml(IFileInfo file, string path, int depth)
    {
        string text;
        using (var reader = new StreamReader(file.CreateReadStream(), Encoding.UTF8))
            text = reader.ReadToEnd();
        return Include().Replace(text, match =>
        {
            var partPath = match.Groups["path"].Value;
            if (depth >= MaxDepth) throw new InvalidOperationException($"{path} includes {partPath} too deep (an include loop?).");
            var part = files.GetFileInfo(partPath);
            if (!part.Exists || part.IsDirectory) throw new FileNotFoundException($"{path} includes {partPath}, which is not in the app.");
            var indent = match.Groups["indent"].Value;
            var lines = ComposeHtml(part, partPath, depth + 1).TrimEnd('\r', '\n').Split('\n');
            return string.Join('\n', lines.Select(line => line.Length == 0 ? line : indent + line));
        });
    }

    private string ComposeCss(IFileInfo file, string path, string rootDir, int depth)
    {
        string text;
        using (var reader = new StreamReader(file.CreateReadStream(), Encoding.UTF8))
            text = reader.ReadToEnd();
        var currentDir = DirectoryOf(path);
        if (!string.Equals(currentDir, rootDir, StringComparison.Ordinal))
        {
            text = CssUrl().Replace(text, match =>
            {
                var raw = match.Groups["url"].Value.Trim();
                if (raw.Length == 0 || raw.StartsWith('#') || raw.StartsWith('/') || raw.Contains(':', StringComparison.Ordinal))
                    return match.Value;
                var resolved = ResolvePath(currentDir, raw);
                var relative = RelativePath(rootDir, resolved);
                var quote = match.Groups["q"].Value;
                return $"url({quote}{relative}{quote})";
            });
        }
        return CssImport().Replace(text, match =>
        {
            var raw = match.Groups["path"].Value;
            if (depth >= MaxDepth) throw new InvalidOperationException($"{path} imports {raw} too deep (an import loop?).");
            var partPath = ResolvePath(currentDir, raw);
            var part = files.GetFileInfo(partPath);
            if (!part.Exists || part.IsDirectory) throw new FileNotFoundException($"{path} imports {partPath}, which is not in the app.");
            return ComposeCss(part, partPath, rootDir, depth + 1);
        });
    }

    private static string DirectoryOf(string path)
    {
        var normalized = path.Replace('\\', '/').TrimStart('/');
        var slash = normalized.LastIndexOf('/');
        return slash < 0 ? "" : normalized[..(slash + 1)];
    }

    private static string ResolvePath(string baseDir, string relative)
    {
        var segments = new List<string>();
        foreach (var part in (baseDir + relative.Replace('\\', '/')).Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            if (part == ".") continue;
            if (part == ".." && segments.Count > 0) segments.RemoveAt(segments.Count - 1);
            else if (part != "..") segments.Add(part);
        }
        return string.Join('/', segments);
    }

    private static string RelativePath(string fromDir, string toPath)
    {
        var fromParts = fromDir.Split('/', StringSplitOptions.RemoveEmptyEntries);
        var toParts = toPath.Split('/', StringSplitOptions.RemoveEmptyEntries);
        var shared = 0;
        while (shared < fromParts.Length && shared < toParts.Length && string.Equals(fromParts[shared], toParts[shared], StringComparison.Ordinal))
            shared++;
        var ups = Enumerable.Repeat("..", fromParts.Length - shared);
        return string.Join('/', ups.Concat(toParts.Skip(shared)));
    }

    [GeneratedRegex(@"^(?<indent>[ \t]*)<!--\s*include\s+(?<path>[\w./-]+)\s*-->[ \t]*$", RegexOptions.Multiline, 1000)]
    private static partial Regex Include();

    [GeneratedRegex(@"^[ \t]*@import\s+url\(\s*""(?<path>[^""]+)""\s*\)\s*;[ \t]*$", RegexOptions.Multiline, 1000)]
    private static partial Regex CssImport();

    [GeneratedRegex(@"url\(\s*(?<q>[""']?)(?<url>[^""')]+)\k<q>\s*\)", RegexOptions.None, 1000)]
    private static partial Regex CssUrl();

    private sealed class PageFile(string name, byte[] content, DateTimeOffset lastModified) : IFileInfo
    {
        public bool Exists => true;

        public long Length => content.Length;

        public string? PhysicalPath => null;

        public string Name => name;

        public DateTimeOffset LastModified => lastModified;

        public bool IsDirectory => false;

        public Stream CreateReadStream() => new MemoryStream(content, writable: false);
    }
}

