using System.Net;
using System.Net.Http.Headers;
using Microsoft.Data.Sqlite;
using MPHRegister.Contracts.Settings;
using MPHRegister.Data.Database;
using MPHRegister.Shared.Configuration;
using MPHRegister.Shared.Constants;
using static MPHRegister.UnitTests.Api.Http;

namespace MPHRegister.UnitTests.Api;

[Collection("api")]
public sealed class ApiDataFileTests : IDisposable
{
    private readonly ApiFactory factory = new();

    public void Dispose() => factory.Dispose();

    [Fact]
    public async Task Export_clear_preserves_config_and_bill_numbers_and_restore_brings_all_data_back()
    {
        var app = factory.App();
        await Setup.Basics(app);
        await app.Put("/api/settings", new { firm = new FirmProfile { Name = "DEMO FIRM", HomeStateCode = "08", HomeStateName = "Rajasthan" } }).Ok();
        await app.Post("/api/masters/party", Setup.Party("ALPHA TEXTILES", discount: 2m)).Ok();
        await app.Put("/api/masters/party/rate", new { party = "ALPHA TEXTILES", finish = "F1", rate = 75m }).Ok();

        // Create two entries (one dispatched, one deleted) and one saved bill.
        var e1 = await app.Post("/api/entries", Setup.Entry(10, "ALPHA TEXTILES", finish: "F1", than: 20, dn: "D1", lot: "L1")).Ok();
        var e2 = await app.Post("/api/entries", Setup.Entry(11, "ALPHA TEXTILES", finish: "F1", than: 15, dn: "D2", lot: "L2", dispatched: false)).Ok();
        await app.Delete($"/api/entries/{e2.GetProperty("id").GetInt64()}").Ok();

        var built = await app.Post("/api/billing/build", new
        {
            party = "ALPHA TEXTILES",
            month = "2026-10",
            billDate = "2026-10-31",
            periodFrom = "2026-10-01",
            periodTo = "2026-10-31",
            entryIds = new[] { e1.GetProperty("id").GetInt64() },
        }).Ok();
        await app.Post("/api/billing/save", new { invoices = built }).Ok();

        var beforeSummary = await app.Get("/api/data/summary").Ok<DataSummaryDto>();
        Assert.True(beforeSummary.HasAnyData);
        Assert.Equal(1, beforeSummary.Entries);
        Assert.Equal(1, beforeSummary.SavedBills);
        Assert.Equal(1, beforeSummary.DeletedEntries);
        Assert.Equal("2026-10", beforeSummary.FirstMonth);

        // Download standalone data file copy.
        using var exportResp = await app.Get("/api/data/export");
        Assert.Equal(HttpStatusCode.OK, exportResp.StatusCode);
        var exportedBytes = await exportResp.Content.ReadAsByteArrayAsync();
        Assert.True(exportedBytes.Length > 4096);
        Assert.Equal("SQLite format 3\0", System.Text.Encoding.ASCII.GetString(exportedBytes, 0, 16));

        // Capture dashboard ETag before clearing.
        using var dashBefore = await app.Get("/api/dashboard/facts");
        var tagBefore = dashBefore.Headers.ETag!.Tag;

        // Clear all operational data.
        var cleared = await app.Post("/api/data/clear", new { }).Ok<ClearDataResult>();
        Assert.Equal(1, cleared.Cleared.Entries);
        Assert.Equal(1, cleared.Cleared.SavedBills);
        Assert.False(cleared.Current.HasAnyData);
        Assert.Equal(0, cleared.Current.Entries);
        Assert.Equal(0, cleared.Current.SavedBills);
        Assert.Equal(0, cleared.Current.DeletedEntries);
        Assert.NotNull(cleared.BackupPath);
        Assert.True(File.Exists(cleared.BackupPath));
        Assert.EndsWith("-before-clear.db", cleared.BackupPath, StringComparison.Ordinal);

        // Metadata / config file stayed untouched.
        Assert.Equal("DEMO FIRM", factory.ConfigOnDisk.Firm.Name);
        Assert.Contains(factory.ConfigOnDisk.Parties, p => p.Name == "ALPHA TEXTILES" && p.Rates["F1"] == 75m);

        // Next bill number was preserved (2) and can freely be changed back to 1 in Settings.
        var settingsAfterClear = await app.Get("/api/settings?fy=26-27").Ok();
        Assert.Equal(2, settingsAfterClear.GetProperty("nextSerial").GetInt32());
        var resetSerial = await app.Put("/api/settings", new { fy = "26-27", nextSerial = 1 }).Ok();
        Assert.Equal(1, resetSerial.GetProperty("nextSerial").GetInt32());

        // Clearing again when already empty is refused cleanly.
        var emptyErrors = await app.Post("/api/data/clear", new { }).Refused();
        Assert.Contains(emptyErrors, e => e.Contains("no data", StringComparison.OrdinalIgnoreCase));

        // Dashboard cache invalidated immediately.
        using var dashAfterClearReq = new HttpRequestMessage(HttpMethod.Get, new Uri("/api/dashboard/facts", UriKind.Relative));
        dashAfterClearReq.Headers.IfNoneMatch.Add(EntityTagHeaderValue.Parse(tagBefore));
        using var dashAfterClear = await app.SendAsync(dashAfterClearReq);
        Assert.Equal(HttpStatusCode.OK, dashAfterClear.StatusCode);

        // Preview restoring the downloaded file onto the empty register.
        var preview = await Upload(app, "/api/data/restore/preview", "archive.db", exportedBytes).Ok<RestorePreviewDto>();
        Assert.Equal(1, preview.File.Entries);
        Assert.Equal(1, preview.File.SavedBills);
        Assert.Equal(1, preview.File.DeletedEntries);
        Assert.False(preview.NeedsUpgrade);
        Assert.False(preview.Current.HasAnyData);
        Assert.Empty(preview.MissingParties);

        // Commit restore and verify every entry, bill, deleted entry and next bill number is back.
        var restored = await Upload(app, "/api/data/restore", "archive.db", exportedBytes).Ok<RestoreDataResult>();
        Assert.Equal(1, restored.Restored.Entries);
        Assert.Equal(1, restored.Restored.SavedBills);
        Assert.Equal(1, restored.Restored.DeletedEntries);
        Assert.Null(restored.BackupPath); // Previous DB was empty.

        var invoices = await app.Get("/api/invoices").Ok();
        Assert.Equal(1, invoices.GetArrayLength());
        var settingsRestored = await app.Get("/api/settings?fy=26-27").Ok();
        Assert.Equal(2, settingsRestored.GetProperty("nextSerial").GetInt32());
    }

    [Fact]
    public async Task Restore_upgrades_older_v04_data_file_keeps_current_config_and_adds_missing_names_as_inactive()
    {
        var app = factory.App();
        await Setup.Basics(app);
        await app.Put("/api/settings", new { firm = new FirmProfile { Name = "MY CURRENT FIRM", HomeStateCode = "08", HomeStateName = "Rajasthan" } }).Ok();

        // Add one entry in the live DB so restore also creates a permanent before-restore backup.
        await app.Post("/api/masters/party", Setup.Party("LIVE PARTY")).Ok();
        await app.Post("/api/entries", Setup.Entry(1, "LIVE PARTY", finish: "F1", than: 10, dispatched: false, month: "2026-11")).Ok();

        var fixturePath = Path.Combine(AppContext.BaseDirectory, "fixtures", "v04-seeded.db");
        var v04Bytes = CopyV04WithEntry(fixturePath, "OLD V04 PARTY", "OLD_FIN");

        var preview = await Upload(app, "/api/data/restore/preview", "v04-seeded.db", v04Bytes).Ok<RestorePreviewDto>();
        Assert.True(preview.NeedsUpgrade);
        Assert.Equal(1, preview.File.Entries);
        Assert.True(preview.Current.HasAnyData);
        Assert.Contains("OLD V04 PARTY", preview.MissingParties);
        Assert.Contains("OLD_FIN", preview.MissingFinishes);
        Assert.Contains(preview.Notes, n => n.Contains("older version", StringComparison.OrdinalIgnoreCase));

        var restored = await Upload(app, "/api/data/restore", "v04-seeded.db", v04Bytes).Ok<RestoreDataResult>();
        Assert.Equal(preview.DataVersion, restored.UpgradedFromVersion);
        Assert.Equal(1, restored.Restored.Entries);
        Assert.NotNull(restored.BackupPath);
        Assert.True(File.Exists(restored.BackupPath));
        Assert.EndsWith("-before-restore.db", restored.BackupPath, StringComparison.Ordinal);

        // Current firm details and existing active party stayed intact; missing names from v04 were added inactive.
        Assert.Equal("MY CURRENT FIRM", factory.ConfigOnDisk.Firm.Name);
        Assert.Contains(factory.ConfigOnDisk.Parties, p => p.Name == "LIVE PARTY" && p.Active);
        Assert.Contains("OLD V04 PARTY", restored.AddedParties);
        Assert.Contains("OLD_FIN", restored.AddedFinishes);
        Assert.Contains(factory.ConfigOnDisk.Parties, p => p.Name == "OLD V04 PARTY" && !p.Active);
        Assert.Contains(factory.ConfigOnDisk.Finishes, f => f.Name == "OLD_FIN" && !f.Active);
    }

    [Fact]
    public async Task Restore_rejects_invalid_and_newer_version_files_without_changing_live_data()
    {
        var app = factory.App();
        await Setup.Basics(app);
        await app.Post("/api/masters/party", Setup.Party("SAFE PARTY")).Ok();
        await app.Post("/api/entries", Setup.Entry(1, "SAFE PARTY", finish: "F1", than: 5, dispatched: false)).Ok();

        // 1. Wrong file extension.
        var extErrors = await Upload(app, "/api/data/restore/preview", "notes.txt", "hello"u8.ToArray()).Refused();
        Assert.Contains(extErrors, e => e.Contains(".db", StringComparison.OrdinalIgnoreCase));

        // 2. Non-SQLite content with .db extension.
        var badHeader = await Upload(app, "/api/data/restore", "fake.db", "not a sqlite database file at all"u8.ToArray()).Refused();
        Assert.Contains(badHeader, e => e.Contains("not a valid", StringComparison.OrdinalIgnoreCase));

        // 3. Random SQLite DB without MPH Register tables.
        var randomDb = CreateTempSqliteDb("CREATE TABLE random_stuff(id INTEGER PRIMARY KEY); PRAGMA user_version = 1;");
        var randomErrors = await Upload(app, "/api/data/restore/preview", "other.db", randomDb).Refused();
        Assert.Contains(randomErrors, e => e.Contains("not an MPH Register", StringComparison.OrdinalIgnoreCase));

        // 4. Newer schema version than this app supports.
        var futureDb = CreateTempSqliteDb($"PRAGMA user_version = {DatabaseInitializer.LatestVersion + 5};");
        var futureErrors = await Upload(app, "/api/data/restore", "future.db", futureDb).Refused();
        Assert.Contains(futureErrors, e => e.Contains("newer version", StringComparison.OrdinalIgnoreCase));

        // Live data was completely untouched.
        var summary = await app.Get("/api/data/summary").Ok<DataSummaryDto>();
        Assert.Equal(1, summary.Entries);
    }

    [Fact]
    public void Permanent_clear_and_restore_backups_are_not_pruned_by_normal_backup_rotation()
    {
        var dir = Directory.CreateTempSubdirectory("mph-backup-keep-").FullName;
        try
        {
            var options = new DataOptions { DataDirectory = dir, BackupsToKeep = 2 };
            var factoryConn = new SqliteConnectionFactory(options);
            var backups = new BackupService(options);
            using var conn = factoryConn.Open();
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "CREATE TABLE t(id INTEGER PRIMARY KEY);";
                cmd.ExecuteNonQuery();
            }

            var beforeClear = backups.Backup(conn, "before-clear");
            var beforeRestore = backups.Backup(conn, "before-restore");
            for (var i = 0; i < 5; i++) backups.Backup(conn, "start");

            Assert.True(File.Exists(beforeClear));
            Assert.True(File.Exists(beforeRestore));
            Assert.Equal(2, Directory.GetFiles(options.BackupDirectory, "mph-data-*-start.db").Length);
        }
        finally
        {
            SqliteConnection.ClearAllPools();
            Directory.Delete(dir, recursive: true);
        }
    }

    private static Task<HttpResponseMessage> Upload(HttpClient app, string url, string fileName, byte[] bytes)
    {
        var content = new MultipartFormDataContent();
        var fileContent = new ByteArrayContent(bytes);
        fileContent.Headers.ContentType = MediaTypeHeaderValue.Parse("application/octet-stream");
        content.Add(fileContent, "file", fileName);
        return app.PostAsync(new Uri(url, UriKind.Relative), content);
    }

    private static byte[] CopyV04WithEntry(string fixturePath, string party, string finish)
    {
        var path = Path.Combine(Path.GetTempPath(), $"mph-v04-{Guid.NewGuid():N}.db");
        File.Copy(fixturePath, path, overwrite: true);
        try
        {
            using (var conn = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString()))
            {
                conn.Open();
                using var cmd = conn.CreateCommand();
                cmd.CommandText = """
                    INSERT INTO entries(register_month, inward_no, entry_date, party, design_no, lot_no, repair, than, tp, two_part, finish, carried_over, created_at, updated_at)
                    VALUES ('2025-10', 1, '2025-10-05', $party, 'D9', 'L9', 0, 12, 0, 0, $finish, 0, '2025-10-05 10:00:00', '2025-10-05 10:00:00');
                    """;
                cmd.Parameters.AddWithValue("$party", party);
                cmd.Parameters.AddWithValue("$finish", finish);
                cmd.ExecuteNonQuery();
            }
            return File.ReadAllBytes(path);
        }
        finally
        {
            if (File.Exists(path)) File.Delete(path);
        }
    }

    private static byte[] CreateTempSqliteDb(string sql)
    {
        var path = Path.Combine(Path.GetTempPath(), $"mph-test-db-{Guid.NewGuid():N}.db");
        try
        {
            using (var conn = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString()))
            {
                conn.Open();
                using var cmd = conn.CreateCommand();
                cmd.CommandText = sql;
                cmd.ExecuteNonQuery();
            }
            return File.ReadAllBytes(path);
        }
        finally
        {
            if (File.Exists(path)) File.Delete(path);
        }
    }
}
