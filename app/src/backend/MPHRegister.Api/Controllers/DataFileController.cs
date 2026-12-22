using Microsoft.AspNetCore.Mvc;
using MPHRegister.Contracts.Settings;
using MPHRegister.Services.Interfaces;
using MPHRegister.Shared.Constants;
using MPHRegister.Shared.Exceptions;

namespace MPHRegister.Api.Controllers;

/// <summary>
/// Managing the operational data file (mph-data.db): inspecting counts, downloading a standalone backup copy,
/// clearing all operational data for a clean slate (without touching mph-config.json), and restoring a saved data file.
/// </summary>
[Route("api/data")]
public sealed class DataFileController(IDataFileService data) : ApiControllerBase
{
    private static readonly string[] Extensions = [".db", ".sqlite", ".sqlite3"];

    [HttpGet("summary")]
    public ActionResult<DataSummaryDto> Summary() => data.Summary();

    [HttpGet("export")]
    public IActionResult Export()
    {
        var (tempPath, fileName) = data.ExportToTempFile();
        try
        {
            var stream = new FileStream(tempPath, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.DeleteOnClose);
            return File(stream, "application/vnd.sqlite3", fileName);
        }
        catch
        {
            TryDelete(tempPath);
            throw;
        }
    }

    [HttpPost("clear")]
    public ActionResult<ClearDataResult> Clear() => data.Clear();

    [HttpPost("restore/preview")]
    [RequestSizeLimit(Limits.MaxDataFileBytes)]
    [RequestFormLimits(MultipartBodyLengthLimit = Limits.MaxDataFileBytes)]
    public async Task<ActionResult<RestorePreviewDto>> PreviewRestore(CancellationToken cancellationToken)
    {
        var file = await ReadDataFile(cancellationToken);
        return await WithTempCopy(file, path => data.PreviewRestore(path, Path.GetFileName(file.FileName), file.Length), cancellationToken);
    }

    [HttpPost("restore")]
    [RequestSizeLimit(Limits.MaxDataFileBytes)]
    [RequestFormLimits(MultipartBodyLengthLimit = Limits.MaxDataFileBytes)]
    public async Task<ActionResult<RestoreDataResult>> Restore(CancellationToken cancellationToken)
    {
        var file = await ReadDataFile(cancellationToken);
        return await WithTempCopy(file, path => data.Restore(path, Path.GetFileName(file.FileName), file.Length), cancellationToken);
    }

    private async Task<IFormFile> ReadDataFile(CancellationToken cancellationToken)
    {
        const string missing = "Choose a saved MPH Register data file (.db).";
        if (!Request.HasFormContentType) throw new AppValidationException(missing);
        // Reads form manually so missing/non-multipart uploads return AppValidationException instead of default 415/400.
#pragma warning disable S6932
        var form = await Request.ReadFormAsync(cancellationToken);
        var file = form.Files.GetFile("file");
#pragma warning restore S6932
        if (file is null || file.Length == 0) throw new AppValidationException(missing);
        if (!Extensions.Contains(Path.GetExtension(file.FileName).ToLowerInvariant()))
            throw new AppValidationException("Only MPH Register data files (.db) can be restored.");
        return file;
    }

    private static async Task<T> WithTempCopy<T>(IFormFile file, Func<string, T> work, CancellationToken cancellationToken)
    {
        var temp = Path.Combine(Path.GetTempPath(), $"mph-restore-upload-{Guid.NewGuid():N}.db");
        try
        {
            await using (var output = System.IO.File.Create(temp)) await file.CopyToAsync(output, cancellationToken);
            return work(temp);
        }
        finally
        {
            TryDelete(temp);
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (System.IO.File.Exists(path)) System.IO.File.Delete(path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Best-effort cleanup of temporary upload.
        }
    }
}
