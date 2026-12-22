using MPHRegister.Contracts.Settings;

namespace MPHRegister.Services.Interfaces;

public interface IDataFileService
{
    DataSummaryDto Summary();

    (string TempPath, string FileName) ExportToTempFile();

    ClearDataResult Clear();

    RestorePreviewDto PreviewRestore(string filePath, string fileName, long fileSize);

    RestoreDataResult Restore(string filePath, string fileName, long fileSize);
}
