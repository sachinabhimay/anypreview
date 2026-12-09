// Validates every .xlsx under a folder with the Open XML SDK and writes the errors as JSON:
//   dotnet run -c Release -- <folder> <out.json>
// [{ "file": "a/b.xlsx", "errors": [{ "id", "type", "description", "part", "path" }] }, { "file", "exception" }]
using System.Text.Json;
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Validation;

if (args.Length != 2)
{
    Console.Error.WriteLine("usage: OoxmlValidate <folder> <out.json>");
    return 2;
}

var validator = new OpenXmlValidator(FileFormatVersions.Microsoft365) { MaxNumberOfErrors = 200 };
var results = new List<Dictionary<string, object?>>();
foreach (var file in Directory.EnumerateFiles(args[0], "*.xlsx", SearchOption.AllDirectories).Order(StringComparer.Ordinal))
{
    var name = Path.GetRelativePath(args[0], file).Replace('\\', '/');
    try
    {
        using var doc = SpreadsheetDocument.Open(file, false);
        var errors = validator.Validate(doc).Select(e => new Dictionary<string, string?>
        {
            ["id"] = e.Id,
            ["type"] = e.ErrorType.ToString(),
            ["description"] = e.Description,
            ["part"] = e.Part?.Uri.ToString(),
            ["path"] = e.Path?.XPath,
        }).ToList();
        results.Add(new() { ["file"] = name, ["errors"] = errors });
    }
    catch (Exception ex)
    {
        results.Add(new() { ["file"] = name, ["exception"] = $"{ex.GetType().Name}: {ex.Message}" });
    }
}
File.WriteAllText(args[1], JsonSerializer.Serialize(results));
Console.WriteLine($"validated {results.Count} files");
return 0;
