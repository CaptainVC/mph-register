namespace MPHRegister.Contracts.Settings;

/// <summary>What is currently inside a data file (inward entries, bills, Aawak rows and size).</summary>
public sealed record DataSummaryDto(
    string Path,
    string BackupFolder,
    long FileSizeBytes,
    int DataVersion,
    long Entries,
    long Dispatches,
    long SavedBills,
    long CancelledBills,
    long Arrivals,
    long DeletedEntries,
    long DeletedArrivals,
    string? FirstMonth,
    string? LastMonth,
    bool HasAnyData);

/// <summary>Result of clearing all operational data while keeping configuration and next bill numbers.</summary>
public sealed record ClearDataResult(
    DataSummaryDto Cleared,
    DataSummaryDto Current,
    string? BackupPath,
    IReadOnlyDictionary<string, int> PreservedBillNumbers);

/// <summary>Checked summary of an uploaded data file before anything in the app is changed.</summary>
public sealed record RestorePreviewDto(
    string FileName,
    long FileSizeBytes,
    int DataVersion,
    bool NeedsUpgrade,
    DataSummaryDto File,
    DataSummaryDto Current,
    IReadOnlyList<string> MissingParties,
    IReadOnlyList<string> MissingFinishes,
    IReadOnlyList<string> MissingTransporters,
    IReadOnlyList<string> Notes);

/// <summary>Result of restoring a data file into the app.</summary>
public sealed record RestoreDataResult(
    DataSummaryDto Restored,
    DataSummaryDto Previous,
    string? BackupPath,
    int UpgradedFromVersion,
    IReadOnlyList<string> AddedParties,
    IReadOnlyList<string> AddedFinishes,
    IReadOnlyList<string> AddedTransporters);
