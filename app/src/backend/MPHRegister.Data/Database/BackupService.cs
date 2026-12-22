using System.Globalization;
using Microsoft.Data.Sqlite;
using MPHRegister.Shared.Constants;

namespace MPHRegister.Data.Database;

public interface IBackupService
{
    string Backup(SqliteConnection connection, string reason);
}

public sealed class BackupService(DataOptions options) : IBackupService
{
    public string Backup(SqliteConnection connection, string reason)
    {
        ArgumentNullException.ThrowIfNull(connection);
        Directory.CreateDirectory(options.BackupDirectory);
        var stamp = DateTime.Now.ToString(Formats.BackupStamp, CultureInfo.InvariantCulture);
        var target = Path.Combine(options.BackupDirectory, $"mph-data-{stamp}-{reason}.db");
        var suffix = 2;
        while (File.Exists(target))
        {
            target = Path.Combine(options.BackupDirectory, $"mph-data-{stamp}-{suffix}-{reason}.db");
            suffix++;
        }
        using (var command = connection.CreateCommand())
        {
            command.CommandText = "VACUUM INTO $target;";
            command.Parameters.AddWithValue("$target", target);
            command.ExecuteNonQuery();
        }
        foreach (var old in Directory.GetFiles(options.BackupDirectory, "mph-data-*.db")
            .Where(f => !IsPermanentBackup(f))
            .OrderByDescending(f => f, StringComparer.Ordinal)
            .Skip(options.BackupsToKeep))
        {
            File.Delete(old);
        }
        return target;
    }

    // Backups taken right before clearing or restoring the whole data file are kept until the user removes them.
    private static bool IsPermanentBackup(string path) =>
        path.EndsWith("-before-clear.db", StringComparison.Ordinal)
        || path.EndsWith("-before-restore.db", StringComparison.Ordinal);
}
