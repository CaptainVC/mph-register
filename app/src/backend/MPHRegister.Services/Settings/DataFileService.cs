using System.Globalization;
using Dapper;
using Microsoft.Data.Sqlite;
using MPHRegister.Contracts.Settings;
using MPHRegister.Data.Config;
using MPHRegister.Data.Database;
using MPHRegister.Services.Interfaces;
using MPHRegister.Shared.Configuration;
using MPHRegister.Shared.Constants;
using MPHRegister.Shared.Exceptions;
using MPHRegister.Shared.Extensions;

namespace MPHRegister.Services.Settings;

/// <summary>
/// Exports a standalone copy of the data file, clears all operational data (keeping configuration and next bill numbers),
/// and validates/restores a saved data file safely via SQLite's online backup API.
/// </summary>
public sealed class DataFileService(
    DataOptions options,
    IConnectionFactory factory,
    IBackupService backups,
    IConfigStore config,
    IDatabaseInitializer initializer,
    DataRevision revision,
    TimeProvider clock) : IDataFileService
{
    private static readonly byte[] SqliteHeader = "SQLite format 3\0"u8.ToArray();
    private static readonly string[] CoreTables = ["settings", "entries", "dispatches", "import_batches"];
    private static readonly string[] BillingTables = ["invoices", "invoice_lines", "invoice_entries"];
    private static readonly string[] CoreEntryColumns = ["id", "register_month", "inward_no", "entry_date", "party", "finish"];

    private readonly Lock gate = new();

    public DataSummaryDto Summary()
    {
        lock (gate)
        {
            using var connection = factory.Open();
            return ReadSummary(connection, options.DatabasePath, FileLength(options.DatabasePath), options.BackupDirectory);
        }
    }

    public (string TempPath, string FileName) ExportToTempFile()
    {
        var tempPath = Path.Combine(Path.GetTempPath(), $"mph-data-export-{Guid.NewGuid():N}.db");
        var fileName = $"mph-data-{clock.GetLocalNow().ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture)}.db";
        try
        {
            lock (gate)
            {
                using var connection = factory.Open();
                using var command = connection.CreateCommand();
                command.CommandText = "VACUUM INTO $target;";
                command.Parameters.AddWithValue("$target", tempPath);
                command.ExecuteNonQuery();
            }
            return (tempPath, fileName);
        }
        catch
        {
            TryDeleteFiles(tempPath);
            throw;
        }
    }

    public ClearDataResult Clear()
    {
        lock (gate)
        {
            DataSummaryDto before;
            Dictionary<string, int> nextSerials;
            string backupPath;

            using (var connection = factory.Open())
            {
                before = ReadSummary(connection, options.DatabasePath, FileLength(options.DatabasePath), options.BackupDirectory);
                if (!before.HasAnyData) throw new AppValidationException("There is no data to clear.");

                nextSerials = EffectiveNextSerials(connection);
                backupPath = backups.Backup(connection, "before-clear");

                var tables = UserTables(connection);
                var hasSequence = TableExists(connection, "sqlite_sequence");

                ExecuteNonQuery(connection, "PRAGMA foreign_keys = OFF;");
                try
                {
                    using (var transaction = connection.BeginTransaction(deferred: false))
                    {
                        foreach (var table in tables)
                        {
                            // Table names come exclusively from sqlite_master on this database.
#pragma warning disable S2077
                            ExecuteNonQuery(connection, $"DELETE FROM {QuoteIdentifier(table)};", transaction);
#pragma warning restore S2077
                        }
                        if (hasSequence) ExecuteNonQuery(connection, "DELETE FROM sqlite_sequence;", transaction);

                        foreach (var (fy, next) in nextSerials)
                        {
                            connection.Execute(
                                "INSERT INTO settings(key, value) VALUES (@key, @value);",
                                new { key = SettingKeys.InvoiceNext(fy), value = next.ToString(CultureInfo.InvariantCulture) },
                                transaction);
                        }
                        connection.Execute(
                            "INSERT INTO settings(key, value) VALUES (@key, '0');",
                            new { key = SettingKeys.RepairMarksChecked },
                            transaction);
                        transaction.Commit();
                    }
                }
                finally
                {
                    ExecuteNonQuery(connection, "PRAGMA foreign_keys = ON;");
                }

                var fkProblems = connection.Query<dynamic>("PRAGMA foreign_key_check;").Count();
                if (fkProblems > 0) throw new DataFileException("Data file integrity check failed after clearing.");
                ExecuteNonQuery(connection, "VACUUM;");
            }

            SqliteConnection.ClearAllPools();
            revision.Bump();

            using var afterConnection = factory.Open();
            var after = ReadSummary(afterConnection, options.DatabasePath, FileLength(options.DatabasePath), options.BackupDirectory);
            return new ClearDataResult(before, after, backupPath, nextSerials);
        }
    }

    public RestorePreviewDto PreviewRestore(string filePath, string fileName, long fileSize)
    {
        ArgumentException.ThrowIfNullOrEmpty(filePath);
        ValidateHeader(filePath, fileSize);
        var staging = CopyToTemp(filePath);
        try
        {
            using var candidate = OpenUnpooled(staging, SqliteOpenMode.ReadWrite);
            ExecuteNonQuery(candidate, "PRAGMA query_only = ON;");
            var version = ValidateMphDatabase(candidate);
            var fileSummary = ReadSummary(candidate, fileName, fileSize, options.BackupDirectory);
            var (missingParties, missingFinishes, missingTransporters) = MissingConfigNames(candidate);

            DataSummaryDto currentSummary;
            lock (gate)
            {
                using var live = factory.Open();
                currentSummary = ReadSummary(live, options.DatabasePath, FileLength(options.DatabasePath), options.BackupDirectory);
            }

            var needsUpgrade = version < DatabaseInitializer.LatestVersion;
            var notes = BuildPreviewNotes(version, needsUpgrade, missingParties, missingFinishes, missingTransporters);
            return new RestorePreviewDto(fileName, fileSize, version, needsUpgrade, fileSummary, currentSummary,
                missingParties, missingFinishes, missingTransporters, notes);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            TryDeleteFiles(staging);
        }
    }

    public RestoreDataResult Restore(string filePath, string fileName, long fileSize)
    {
        ArgumentException.ThrowIfNullOrEmpty(filePath);
        ValidateHeader(filePath, fileSize);
        var staging = CopyToTemp(filePath);
        try
        {
            int originalVersion;
            using (var staged = OpenUnpooled(staging, SqliteOpenMode.ReadWrite))
            {
                originalVersion = ValidateMphDatabase(staged);
                ExecuteNonQuery(staged, "PRAGMA journal_mode = TRUNCATE;");
                if (originalVersion < DatabaseInitializer.LatestVersion)
                {
                    initializer.ApplyMigrations(staged, keepExistingConfig: true);
                }
                VerifyQuickCheck(staged);

                lock (gate)
                {
                    DataSummaryDto previous;
                    string? backupPath = null;
                    using (var current = factory.Open())
                    {
                        previous = ReadSummary(current, options.DatabasePath, FileLength(options.DatabasePath), options.BackupDirectory);
                        if (previous.HasAnyData) backupPath = backups.Backup(current, "before-restore");
                    }

                    SqliteConnection.ClearAllPools();
                    using (var live = OpenUnpooled(options.DatabasePath, SqliteOpenMode.ReadWriteCreate))
                    {
                        ExecuteNonQuery(live, "PRAGMA busy_timeout = 5000; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
                        staged.BackupDatabase(live);
                    }

                    using var restoredLive = OpenUnpooled(options.DatabasePath, SqliteOpenMode.ReadWriteCreate);
                    ExecuteNonQuery(restoredLive, "PRAGMA busy_timeout = 5000; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
                    var (addedParties, addedFinishes, addedTransporters) = initializer.RunPostLoadChecks(restoredLive);
                    var restoredSummary = ReadSummary(restoredLive, options.DatabasePath, FileLength(options.DatabasePath), options.BackupDirectory);

                    SqliteConnection.ClearAllPools();
                    revision.Bump();

                    return new RestoreDataResult(restoredSummary, previous, backupPath, originalVersion, addedParties, addedFinishes, addedTransporters);
                }
            }
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            TryDeleteFiles(staging);
        }
    }

    private static List<string> BuildPreviewNotes(
        int version,
        bool needsUpgrade,
        IReadOnlyList<string> missingParties,
        IReadOnlyList<string> missingFinishes,
        IReadOnlyList<string> missingTransporters)
    {
        var notes = new List<string>();
        if (needsUpgrade)
            notes.Add($"This file is from an older version (data format {version}) and will be upgraded automatically when restored.");
        if (version < 4)
            notes.Add("Your current settings, parties, finishes and rates will be kept; any old lists inside this file will not replace them.");
        if (missingParties.Count > 0)
            notes.Add($"{missingParties.Count} part{(missingParties.Count == 1 ? "y" : "ies")} used in this file will be added to Masters as inactive: {string.Join(", ", missingParties)}.");
        if (missingFinishes.Count > 0)
            notes.Add($"{missingFinishes.Count} finish{(missingFinishes.Count == 1 ? string.Empty : "es")} used in this file will be added to Masters as inactive: {string.Join(", ", missingFinishes)}.");
        if (missingTransporters.Count > 0)
            notes.Add($"{missingTransporters.Count} lorry wala{(missingTransporters.Count == 1 ? string.Empty : "s")} used in this file will be added to Masters as inactive: {string.Join(", ", missingTransporters)}.");
        return notes;
    }

    private (IReadOnlyList<string> Parties, IReadOnlyList<string> Finishes, IReadOnlyList<string> Transporters) MissingConfigNames(SqliteConnection connection)
    {
        var index = ConfigIndex.For(config.Current);
        var hasInvoices = TableExists(connection, "invoices");
        var hasArrivals = TableExists(connection, "arrivals");
        var hasDeletedArrivals = TableExists(connection, "deleted_arrivals");

        var partyQuery = "SELECT DISTINCT party FROM entries";
        if (hasInvoices) partyQuery += " UNION SELECT DISTINCT party FROM invoices";
        if (hasArrivals) partyQuery += " UNION SELECT DISTINCT party FROM arrivals";
        partyQuery += ";";

        // Fixed table names chosen from schema checks above.
#pragma warning disable S2077
        var parties = connection.Query<string>(partyQuery)
#pragma warning restore S2077
            .Select(n => n.NormalizeName())
            .Where(n => n.Length > 0 && index.Party(n) is null)
            .Order(StringComparer.Ordinal)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var finishes = connection.Query<string>("SELECT DISTINCT finish FROM entries;")
            .Select(n => n.NormalizeName())
            .Where(n => n.Length > 0 && index.Finish(n) is null)
            .Order(StringComparer.Ordinal)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var transporters = new List<string>();
        if (hasArrivals)
        {
            var transporterQuery = hasDeletedArrivals
                ? "SELECT DISTINCT transporter FROM arrivals UNION SELECT DISTINCT transporter FROM deleted_arrivals;"
                : "SELECT DISTINCT transporter FROM arrivals;";
#pragma warning disable S2077
            transporters = connection.Query<string>(transporterQuery)
#pragma warning restore S2077
                .Select(n => n.NormalizeName())
                .Where(n => n.Length > 0 && index.Transporter(n) is null)
                .Order(StringComparer.Ordinal)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
        }

        return (parties, finishes, transporters);
    }

    private static void ValidateHeader(string filePath, long fileSize)
    {
        if (fileSize < SqliteHeader.Length)
            throw new AppValidationException("This file is empty or not a valid MPH Register data file.");
        Span<byte> header = stackalloc byte[SqliteHeader.Length];
        using var stream = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read);
        var read = stream.ReadAtLeast(header, header.Length, throwOnEndOfStream: false);
        if (read < SqliteHeader.Length || !header.SequenceEqual(SqliteHeader))
            throw new AppValidationException("This file is not a valid MPH Register data file (.db).");
    }

    private static int ValidateMphDatabase(SqliteConnection connection)
    {
        try
        {
            VerifyQuickCheck(connection);
            var version = Convert.ToInt32(ExecuteScalar(connection, "PRAGMA user_version;"), CultureInfo.InvariantCulture);
            if (version > DatabaseInitializer.LatestVersion)
            {
                throw new AppValidationException(
                    $"This data file was made by a newer version of MPH Register (data format {version}). Update the app before restoring it.");
            }
            if (version < 1)
                throw new AppValidationException("This is not an MPH Register data file.");

            var tables = UserTables(connection).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (CoreTables.Any(t => !tables.Contains(t))
                || (version >= 2 && BillingTables.Any(t => !tables.Contains(t)))
                || (version >= 10 && !tables.Contains("arrivals")))
            {
                throw new AppValidationException("This file is not an MPH Register data file (expected tables are missing).");
            }

            var entryColumns = connection.Query<string>("SELECT name FROM pragma_table_info('entries');")
                .ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (CoreEntryColumns.Any(c => !entryColumns.Contains(c)))
                throw new AppValidationException("This file is not an MPH Register data file (entry columns do not match).");

            return version;
        }
        catch (SqliteException ex)
        {
            throw new AppValidationException($"This data file is damaged or cannot be read ({ex.Message}).");
        }
    }

    private static void VerifyQuickCheck(SqliteConnection connection)
    {
        var check = ExecuteScalar(connection, "PRAGMA quick_check;")?.ToString();
        if (!string.Equals(check, "ok", StringComparison.Ordinal))
        {
            var reason = string.IsNullOrWhiteSpace(check) ? "integrity check failed" : check;
            if (reason.Length > 160) reason = reason[..160] + "…";
            throw new AppValidationException($"This data file is damaged ({reason}).");
        }
    }

    private static Dictionary<string, int> EffectiveNextSerials(SqliteConnection connection)
    {
        var result = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var stored = connection.Query<(string Key, string Value)>(
            "SELECT key, value FROM settings WHERE key LIKE @prefix;",
            new { prefix = SettingKeys.InvoiceNextPrefix + "%" });
        foreach (var (key, value) in stored)
        {
            var fy = key[SettingKeys.InvoiceNextPrefix.Length..];
            if (fy.Length > 0 && int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) && parsed >= 1)
                result[fy] = parsed;
        }
        if (TableExists(connection, "invoices"))
        {
            var maxByFy = connection.Query<(string Fy, int MaxSerial)>("SELECT fy, COALESCE(MAX(serial), 0) FROM invoices GROUP BY fy;");
            foreach (var (fy, maxSerial) in maxByFy)
            {
                if (string.IsNullOrWhiteSpace(fy) || maxSerial <= 0) continue;
                var candidate = maxSerial + 1;
                result[fy] = Math.Max(result.GetValueOrDefault(fy, 1), candidate);
            }
        }
        return result;
    }

    private static DataSummaryDto ReadSummary(SqliteConnection connection, string path, long fileSizeBytes, string backupFolder)
    {
        var version = Convert.ToInt32(ExecuteScalar(connection, "PRAGMA user_version;"), CultureInfo.InvariantCulture);
        var tables = UserTables(connection).ToHashSet(StringComparer.OrdinalIgnoreCase);

        var entries = tables.Contains("entries") ? connection.ExecuteScalar<long>("SELECT COUNT(*) FROM entries;") : 0;
        var dispatches = tables.Contains("dispatches") ? connection.ExecuteScalar<long>("SELECT COUNT(*) FROM dispatches;") : 0;
        var savedBills = tables.Contains("invoices") ? connection.ExecuteScalar<long>("SELECT COUNT(*) FROM invoices WHERE status = 'saved';") : 0;
        var cancelledBills = tables.Contains("invoices") ? connection.ExecuteScalar<long>("SELECT COUNT(*) FROM invoices WHERE status = 'cancelled';") : 0;
        var arrivals = tables.Contains("arrivals") ? connection.ExecuteScalar<long>("SELECT COUNT(*) FROM arrivals;") : 0;
        var deletedEntries = tables.Contains("deleted_entries") ? connection.ExecuteScalar<long>("SELECT COUNT(*) FROM deleted_entries;") : 0;
        var deletedArrivals = tables.Contains("deleted_arrivals") ? connection.ExecuteScalar<long>("SELECT COUNT(*) FROM deleted_arrivals;") : 0;

        var months = new List<string>();
        if (entries > 0)
        {
            var (min, max) = connection.QuerySingle<(string? Min, string? Max)>("SELECT MIN(register_month), MAX(register_month) FROM entries;");
            if (!string.IsNullOrEmpty(min)) months.Add(min);
            if (!string.IsNullOrEmpty(max)) months.Add(max);
        }
        if (savedBills + cancelledBills > 0)
        {
            var (min, max) = connection.QuerySingle<(string? Min, string? Max)>("SELECT MIN(bill_month), MAX(bill_month) FROM invoices;");
            if (!string.IsNullOrEmpty(min)) months.Add(min);
            if (!string.IsNullOrEmpty(max)) months.Add(max);
        }
        if (arrivals > 0)
        {
            var (min, max) = connection.QuerySingle<(string? Min, string? Max)>("SELECT MIN(aawak_month), MAX(aawak_month) FROM arrivals;");
            if (!string.IsNullOrEmpty(min)) months.Add(min);
            if (!string.IsNullOrEmpty(max)) months.Add(max);
        }

        string? firstMonth = months.Count > 0 ? months.Min(StringComparer.Ordinal) : null;
        string? lastMonth = months.Count > 0 ? months.Max(StringComparer.Ordinal) : null;

        var hasAnyData = entries > 0 || dispatches > 0 || savedBills > 0 || cancelledBills > 0
            || arrivals > 0 || deletedEntries > 0 || deletedArrivals > 0
            || HasAnyOtherOperationalRows(connection, tables);

        return new DataSummaryDto(path, backupFolder, fileSizeBytes, version, entries, dispatches,
            savedBills, cancelledBills, arrivals, deletedEntries, deletedArrivals, firstMonth, lastMonth, hasAnyData);
    }

    private static bool HasAnyOtherOperationalRows(SqliteConnection connection, HashSet<string> tables)
    {
        foreach (var table in tables)
        {
            if (string.Equals(table, "settings", StringComparison.OrdinalIgnoreCase)) continue;
#pragma warning disable S2077
            var hasRow = connection.ExecuteScalar<long>($"SELECT EXISTS(SELECT 1 FROM {QuoteIdentifier(table)});");
#pragma warning restore S2077
            if (hasRow != 0) return true;
        }
        return false;
    }

    private static List<string> UserTables(SqliteConnection connection) =>
        connection.Query<string>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;").ToList();

    private static bool TableExists(SqliteConnection connection, string name) =>
        connection.ExecuteScalar<long>("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = @name;", new { name }) > 0;

    private static string QuoteIdentifier(string name) => "\"" + name.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"";

    private static SqliteConnection OpenUnpooled(string path, SqliteOpenMode mode)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = mode,
            Pooling = false,
            ForeignKeys = true,
        }.ToString());
        connection.Open();
        return connection;
    }

    private static void ExecuteNonQuery(SqliteConnection connection, string sql, SqliteTransaction? transaction = null)
    {
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
#pragma warning disable S2077
        command.CommandText = sql;
#pragma warning restore S2077
        command.ExecuteNonQuery();
    }

    private static object? ExecuteScalar(SqliteConnection connection, string sql)
    {
        using var command = connection.CreateCommand();
#pragma warning disable S2077
        command.CommandText = sql;
#pragma warning restore S2077
        return command.ExecuteScalar();
    }

    private static long FileLength(string path) => File.Exists(path) ? new FileInfo(path).Length : 0;

    private static string CopyToTemp(string sourcePath)
    {
        var staging = Path.Combine(Path.GetTempPath(), $"mph-data-stage-{Guid.NewGuid():N}.db");
        File.Copy(sourcePath, staging, overwrite: true);
        return staging;
    }

    private static void TryDeleteFiles(string basePath)
    {
        foreach (var path in new[] { basePath, basePath + "-journal", basePath + "-wal", basePath + "-shm" })
        {
            try
            {
                if (File.Exists(path)) File.Delete(path);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // Best-effort cleanup of temporary files.
            }
        }
    }
}
