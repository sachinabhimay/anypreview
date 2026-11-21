# Client-side (browser) file type detection for a document viewer

Research date: 2026-11-21. Primary sources: file-type v22.3.0 source code (read directly from GitHub), the @file-type/cfbf package source (read from the npm tarball), MS-CFB and MS-OFFCRYPTO on Microsoft Learn, the WHATWG MIME Sniffing standard, OASIS ODF 1.3 Part 2, W3C EPUB 3.3, MDN, the npm registry and bundlephobia.

Labeling convention: items under **Cited Findings** were checked against the linked source in this session. Items under **Inferences** that carry the tag "(spec knowledge, not re-verified this session)" are well-known values the writer can use, but they were not re-fetched here. Spot-check them against Wikipedia's "List of file signatures" or Gary Kessler's table before publishing.

---

## Q1. Exact magic bytes and offsets for each binary format

### Takeaway
Most binary formats can be identified from fixed bytes at offset 0, using fewer than 16 bytes. The exceptions are ISO-BMFF images (HEIC/AVIF need the `ftyp` major brand at offset 8), RIFF/WebP (needs `WEBP` at offset 8), and the two container families: ZIP (OOXML/ODF/EPUB) and CFB (DOC/XLS/PPT and encrypted OOXML). The containers need a second, structural pass.

### Cited Findings
- **WHATWG image table, verbatim (pattern / mask):**
  - ICO `00 00 01 00` and CUR `00 00 02 00`
  - BMP `42 4D` ("BM")
  - GIF `47 49 46 38 37 61` ("GIF87a") and `47 49 46 38 39 61` ("GIF89a")
  - WebP `52 49 46 46 ?? ?? ?? ?? 57 45 42 50 56 50`, mask `FF FF FF FF 00 00 00 00 FF FF FF FF FF FF`. This is "RIFF", a 4-byte size, then "WEBPVP".
  - PNG `89 50 4E 47 0D 0A 1A 0A`
  - JPEG `FF D8 FF`

  — [WHATWG MIME Sniffing §6.1](https://mimesniff.spec.whatwg.org/)
- **PDF:** `25 50 44 46 2D` ("%PDF-") → application/pdf. PostScript is `25 21 50 53 2D 41 64 6F 62 65 2D` ("%!PS-Adobe-"). — [WHATWG MIME Sniffing §7.1](https://mimesniff.spec.whatwg.org/)
- **PDF inside file-type:** file-type checks `%PDF` at offset 0. It also falls back to "Assume this is just a normal PDF" when a ZIP parse fails but the buffer starts with `%PDF`. — [file-type source/index.js](https://github.com/sindresorhus/file-type/blob/main/source/index.js)
- **CFB/OLE2:** `D0 CF 11 E0 A1 B1 1A E1` at offset 0. The header is 512 bytes:
  - Header CLSID (16 bytes, must be zero) at offset 8.
  - Minor version (0x003E) at 24, major version (3 or 4) at 26.
  - Byte order `FE FF` (0xFFFE little-endian) at 28.
  - Sector shift at 30: 0x0009 means 512-byte sectors (v3), 0x000C means 4096-byte sectors (v4).
  - Mini sector shift 0x0006, then 6 reserved bytes.
  - Number of directory sectors at 40, number of FAT sectors at 44, first directory sector location at 48.
  - Transaction signature at 52, mini stream cutoff 0x00001000 at 56.
  - First mini-FAT sector at 60, number of mini-FAT sectors at 64, first DIFAT sector at 68, number of DIFAT sectors at 72.
  - DIFAT array (109 × 4 bytes = 436 bytes) at 76.
  - In v4 files, the rest of the first 4096-byte sector is zero-filled.

  — [MS-CFB Compound File Header](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-cfb/05060311-bfce-4b12-874d-71fd4ce63aea)
- **RTF:** file-type matches the ASCII string `{\rtf` at offset 0 → `application/rtf`. — [file-type source/index.js](https://github.com/sindresorhus/file-type/blob/main/source/index.js)
- **TIFF:** file-type looks for `49 49` ("II", little-endian) or `4D 4D` ("MM", big-endian) at offset 0. It then calls `readTiffHeader()`, which checks the version word and separates TIFF from TIFF-based raw formats (CR2, NEF, ARW and so on). — [file-type source/index.js](https://github.com/sindresorhus/file-type/blob/main/source/index.js)
- **RIFF disambiguation in file-type:** `RIFF` at offset 0, then `WEBP` at offset 8 → image/webp, or `AVI` at offset 8 → video. — [file-type source/index.js](https://github.com/sindresorhus/file-type/blob/main/source/index.js)
- **ISO-BMFF (HEIC/HEIF/AVIF):** file-type requires `ftyp` at offset 4 and a printable first brand byte at offset 8. It then switches on the 4-character major brand at offset 8:
  - `avif` / `avis` → image/avif
  - `mif1` → image/heif
  - `msf1` → image/heif-sequence
  - `heic` / `heix` → image/heic
  - `hevc` / `hevx` → image/heic-sequence
  - `qt  ` → video/quicktime
  - anything else falls through to mp4 types

  The source comments that `ftyp` is "not required to be first, but it's recommended to be". — [file-type source/index.js](https://github.com/sindresorhus/file-type/blob/main/source/index.js)
- **ZIP:** file-type sends ZIP data to `detectZip()`, which walks local file headers using `@tokenizer/inflate`'s `ZipHandler`. — [file-type source/detectors/zip.js](https://github.com/sindresorhus/file-type/blob/main/source/detectors/zip.js)
- **ICO vs CUR:** file-type returns `ico` for `00 00 01 00` and `cur` for `00 00 02 00`. Both report image/x-icon. — [file-type source/index.js](https://github.com/sindresorhus/file-type/blob/main/source/index.js)

### Inferences
- Consolidated signature table. Values not cited above are tagged (spec knowledge, not re-verified this session).

| Format | Offset | Bytes | Notes |
|---|---|---|---|
| PDF | 0 | `25 50 44 46 2D` `%PDF-` | Cited. ISO 32000 lets the header appear within the first 1024 bytes, and Acrobat tolerates leading junk. Scanning the first 1 KB for `%PDF-` is more lenient (spec knowledge, not re-verified this session). |
| ZIP (local header) | 0 | `50 4B 03 04` `PK\3\4` | Empty archive: `50 4B 05 06`. Spanned archive: `50 4B 07 08` (spec knowledge, not re-verified this session). |
| ZIP EOCD | end−22 (up to end−65557 with a comment) | `50 4B 05 06` | Used to find the central directory (spec knowledge, not re-verified this session). |
| ZIP central directory entry | variable | `50 4B 01 02` | (spec knowledge, not re-verified this session) |
| CFB/OLE2 | 0 | `D0 CF 11 E0 A1 B1 1A E1` | Cited (MS-CFB). |
| RTF | 0 | `7B 5C 72 74 66` `{\rtf` | Cited (file-type). |
| PNG | 0 | `89 50 4E 47 0D 0A 1A 0A` | Cited. APNG is PNG with an `acTL` chunk before `IDAT`. |
| JPEG | 0 | `FF D8 FF` | Cited. |
| GIF | 0 | `GIF87a` / `GIF89a` | Cited. |
| WebP | 0 / 8 | `RIFF` + size + `WEBP` | Cited. The next 4 bytes, `VP8 ` / `VP8L` / `VP8X`, give the subtype. |
| BMP | 0 | `42 4D` `BM` | Cited. Weak signature: check that the DIB header size at offset 14 is 12/40/52/56/108/124 to reduce false positives (spec knowledge, not re-verified this session). |
| ICO / CUR | 0 | `00 00 01 00` / `00 00 02 00` | Cited. Weak signature: check that the image count at offset 4 is non-zero. |
| TIFF | 0 | `49 49 2A 00` (LE) / `4D 4D 00 2A` (BE) | The II/MM prefixes are cited. The `2A` version word is spec knowledge, not re-verified this session. BigTIFF uses `2B`. |
| HEIC/HEIF/AVIF | 4 | `66 74 79 70` `ftyp`, major brand at 8 | Cited. Also scan the compatible-brands list (offset 16 to the box size) for `avif`, `heic`, `mif1`, because some files carry a generic major brand (spec knowledge, not re-verified this session). |
| PostScript | 0 | `%!PS-Adobe-` | Cited. |

- Read at least 4100 bytes for detection. That is file-type's default sample size, and it covers every offset-0 signature plus the CFB header. Container formats then need extra targeted reads (see Q2 and Q3).

### Gaps
- I did not fetch ISO 32000-2 directly to confirm the exact rule for header position.
- I did not fetch the ISO/IEC 14496-12 and 23008-12 text. The HEIF and AVIF brand lists come from file-type's implementation.

---

## Q2. Telling DOCX, PPTX, XLSX, XLSM, ODF and EPUB apart (all ZIP), cheaply

### Takeaway
Read `[Content_Types].xml` and find the `ContentType` of the main part. The main part is the attribute ending in `.main+xml`. That one string separates docx, docm, dotx, xlsx, xlsm, pptx, pptm, ppsx and the other variants. For ODF and EPUB, read the stored, uncompressed `mimetype` entry, which by spec is the first file. Fall back to the directory prefixes `word/`, `xl/` and `ppt/`. The cheapest robust approach in a browser is to read the ZIP central directory from the tail of the file, then inflate only the single small `[Content_Types].xml` entry.

### Cited Findings
- **How file-type finds the main part.** It does a plain string scan of `[Content_Types].xml`: find `.main+xml"`, then take the text back to the previous `"`. This yields the main-part content type with no XML parser.

  The resulting MIME types map as follows (lowercased; file-type appends `.12` for macro-enabled types):
  - `application/vnd.openxmlformats-officedocument.wordprocessingml.document` → docx
  - `application/vnd.ms-word.document.macroenabled` → docm
  - `...wordprocessingml.template` → dotx
  - `application/vnd.ms-word.template.macroenabledtemplate` → dotm
  - `...spreadsheetml.sheet` → xlsx
  - `application/vnd.ms-excel.sheet.macroenabled` → **xlsm**
  - `...spreadsheetml.template` → xltx
  - `application/vnd.ms-excel.template.macroenabled` → xltm
  - `...presentationml.presentation` → pptx
  - `application/vnd.ms-powerpoint.presentation.macroenabled` → pptm
  - `...presentationml.slideshow` → ppsx
  - `application/vnd.ms-powerpoint.slideshow.macroenabled` → ppsm
  - `...presentationml.template` → potx
  - `application/vnd.ms-powerpoint.template.macroenabled` → potm
  - `application/vnd.ms-visio.drawing` → vsdx

  — [file-type source/detectors/zip.js](https://github.com/sindresorhus/file-type/blob/main/source/detectors/zip.js)
- **Directory-name fallback.** file-type records whether any entry name starts with `word/`, `ppt/` or `xl/`. It maps these to docx, pptx and xlsx, checked in that order, but only when `[Content_Types].xml` exists and its handler was skipped (for example, the entry was too large). The README warns that "macro-enabled and template variants are reported as their base types" in this fallback path. — [file-type zip.js](https://github.com/sindresorhus/file-type/blob/main/source/detectors/zip.js), [file-type README](https://github.com/sindresorhus/file-type)
- **The `mimetype` entry.** file-type decodes the entry as UTF-8, trims it, and maps it:
  - `application/epub+zip` → epub
  - `application/vnd.oasis.opendocument.text` → odt (and `-template` → ott)
  - `.spreadsheet` → ods / ots
  - `.presentation` → odp / otp
  - `.graphics` → odg / otg

  — [file-type zip.js](https://github.com/sindresorhus/file-type/blob/main/source/detectors/zip.js)
- **Other ZIP markers in file-type.**
  - `META-INF/mozilla.rsa` → xpi
  - `META-INF/MANIFEST.MF` → jar
  - `classes\d*.dex` → apk
  - Apple iWork: `Index/Document.iwa` together with `Index/MasterSlide*` → Keynote, with `Index/Tables/` → Numbers, otherwise → Pages
  - `3D/*.model` → 3mf

  — [file-type zip.js](https://github.com/sindresorhus/file-type/blob/main/source/detectors/zip.js)
- **file-type does not use the central directory.** It calls `ZipHandler` with `useCentralDirectory: false`, scanning local headers in order. The stated reason is to "keep local-header order and partial-archive detection consistent across input types". It caps scanning at 1024 entries and 1 MiB per entry, and treats errors such as "Encrypted ZIP" or truncated streams as recoverable. Because of this, the README says `[Content_Types].xml` "may trail other entries" and only part of the archive is scanned. — [file-type zip.js](https://github.com/sindresorhus/file-type/blob/main/source/detectors/zip.js), [file-type README](https://github.com/sindresorhus/file-type)
- **ODF `mimetype` rules.** It "shall be the first file of the zip file. It shall not be compressed, and it shall not use an 'extra field' in its header. The content of this file shall be the ASCII encoded MIME media type." Every ODF package must also contain `META-INF/manifest.xml`. — [OASIS ODF 1.3 Part 2 §3.3](https://docs.oasis-open.org/office/OpenDocument/v1.3/os/part2-packages/OpenDocument-v1.3-os-part2-packages.html)
- **EPUB `mimetype` rules.** It must be the first file, contain `application/epub+zip` in US-ASCII, and have "no leading or trailing padding or whitespace" and no BOM. It must not be compressed or encrypted, and must have no extra field in its ZIP header. — [W3C EPUB 3.3 §4.3.3](https://www.w3.org/TR/epub-33/)

### Inferences
- **Constant-offset fast path for ODF and EPUB** (spec knowledge for the ZIP local-header layout, not re-verified this session). When the rules above are followed, the local header is 30 bytes, the filename `mimetype` is 8 bytes, and the extra-field length is 0. So:
  - `bytes[30..38] == "mimetype"`
  - `bytes[38..]` holds the plain ASCII MIME type, e.g. `application/epub+zip` or `application/vnd.oasis.opendocument.text`

  Real-world writers sometimes break these rules, so keep a central-directory fallback.
- **Recommended browser algorithm** for a `Blob`/`File`, or a remote URL with Range support:
  1. Read the last `min(size, 65557)` bytes (22-byte EOCD plus a comment of up to 65535 bytes). Search backwards for `50 4B 05 06`.
  2. In the EOCD, read the entry count (u16 at +10), the central directory size (u32 at +12) and the central directory offset (u32 at +16). If the values are 0xFFFF or 0xFFFFFFFF, look for the ZIP64 EOCD locator `50 4B 06 07` 20 bytes before the EOCD.
  3. Slice the central directory with `blob.slice(off, off + size)`, or one Range request. Walk the entries (signature `50 4B 01 02`, 46-byte fixed header): name length u16 at +28, extra length at +30, comment length at +32, compression method u16 at +10, general-purpose flag u16 at +8 (bit 0 = encrypted), compressed size at +20, local-header offset u32 at +42. Collect the names.
  4. Classify from the names alone:
     - `mimetype` present → read it, since it is stored and uncompressed.
     - `[Content_Types].xml` present → OOXML. Read that one entry: go to its local header, skip `30 + nameLen + extraLen`, and inflate with `DecompressionStream('deflate-raw')` or fflate `inflateSync`. Scan for the `.main+xml"` main-part content type.
     - Otherwise use the directory prefixes `word/`, `xl/`, `ppt/` (and `xl/vbaProject.bin` hints at xlsm), `META-INF/container.xml` (EPUB), or `content.xml` plus `META-INF/manifest.xml` (ODF without a mimetype entry).
     - Otherwise → plain ZIP.
  5. Total I/O is about 64 KB from the tail, plus the central directory (usually a few KB), plus one small entry (usually 1–3 KB). No full decompression is needed.
- Browsers now ship `DecompressionStream` with the `deflate-raw` format, so the single inflate needs no library. fflate (about 12 KB gzipped for the whole package, less when tree-shaken to `inflateSync`) is a small fallback. The browser-support claim is spec knowledge, not re-verified this session.
- **Library fit:**
  - **zip.js** reads the central directory lazily, using an `HttpRangeReader` or a `BlobReader`, so it lists entries without downloading everything. It is heavy at 92 KB gzipped.
  - **JSZip** loads and parses the whole archive into memory. It is unsuitable for cheap sniffing.
  - **fflate's `unzip`** works on a full in-memory buffer, but it accepts a filter callback so unwanted entries are never inflated.

  The zip.js and fflate API claims are spec knowledge, not re-verified this session.
- A document viewer probably needs a ZIP reader for rendering anyway (docx-preview, SheetJS and similar use JSZip or fflate). Reusing it for detection avoids a second dependency.

### Gaps
- I did not verify ECMA-376 Part 2 (OPC) text that names `[Content_Types].xml` and the `.main+xml` convention. The evidence here is file-type's implementation.
- I did not benchmark zip.js or fflate for detection latency.

---

## Q3. Legacy DOC/XLS/PPT in CFB, and encrypted OOXML

### Takeaway
After the CFB signature, you can identify the type cheaply from the root directory entry's CLSID: one read of 512 + dirStart × sectorSize + 96 bytes. That is what @file-type/cfbf does. A more robust method, and the only one that works for encrypted OOXML, is to parse the first directory sector and look at stream names:
- `WordDocument` → DOC
- `Workbook` or `Book` → XLS
- `PowerPoint Document` → PPT
- `EncryptionInfo` + `EncryptedPackage` (+ `\x06DataSpaces`) → password-protected OOXML. Its real type (docx, xlsx or pptx) cannot be known without the password.

### Cited Findings
- file-type core returns only the generic `cfb` (application/x-cfb) for signature `D0 CF 11 E0 A1 B1 1A E1`. The README states that the legacy `.doc`, `.xls`, `.ppt` and `.msi` are not in core, and points to the plugin `@file-type/cfbf`. — [file-type source/index.js](https://github.com/sindresorhus/file-type/blob/main/source/index.js), [file-type README](https://github.com/sindresorhus/file-type)
- **@file-type/cfbf algorithm (v0.2.2, MIT, by Borewit):**
  1. Peek 52 bytes and check the signature.
  2. Require sector shift (byte 30) to be 9 or 12.
  3. Read `sectDirStart` as u32 little-endian at 48; reject values ≥ 0xFFFFFFFE.
  4. Compute `clsidOffset = 512 + sectDirStart * sectorSize + 80`, which is the CLSID of the root directory entry.
  5. Match the 16 bytes there against a CLSID table.

  — [@file-type/cfbf lib/index.js (npm tarball)](https://www.npmjs.com/package/@file-type/cfbf), repo [Borewit/file-type-cfbf](https://github.com/Borewit/file-type-cfbf)
- **CLSIDs in that table:**

  | CLSID | Format |
  |---|---|
  | 00020906-0000-0000-C000-000000000046 | Word 97-2003 (Word.Document.8) |
  | 00020900-0000-0000-C000-000000000046 | Word 6-95 |
  | 00020820-0000-0000-C000-000000000046 | Excel 97-2003 (Excel.Sheet.8) |
  | 00020810-0000-0000-C000-000000000046 | Excel 5-95 |
  | 64818D10-4F9B-11CF-86EA-00AA00B929E8 | PowerPoint 97-2003 (PowerPoint.Show.8) |
  | 00044851-0000-0000-C000-000000000046 | PowerPoint 4.0 |
  | 00021A13 / 00021A14-0000-0000-C000-000000000046 | Visio |
  | 00021201 / 00021200-… | Publisher |

  — [@file-type/cfbf clsid.js](https://www.npmjs.com/package/@file-type/cfbf)
- The CFB header CLSID at offset 8 "MUST be set to all zeroes". So the class ID lives in the root directory entry, not in the header. — [MS-CFB header](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-cfb/05060311-bfce-4b12-874d-71fd4ce63aea)
- An encrypted ECMA-376 (OOXML) document is stored as structured storage (CFB) "utilizing the data spaces construct". The streams and storages in the `\0x06DataSpaces` storage MUST be present. — [MS-OFFCRYPTO §2.3.4 ECMA-376 Document Encryption](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offcrypto/4f2e28a1-624a-4bed-b3ec-816f0df484ff)
- MS-OFFCRYPTO also defines "Office Binary Document RC4 CryptoAPI Encryption" for legacy binary files. These keep their normal container (still `WordDocument` and so on), but with encrypted content. — [MS-OFFCRYPTO EncryptionVerifier](https://learn.microsoft.com/en-us/openspecs/office_file_formats/ms-offcrypto/e5ad39b8-9bc1-4a19-bad3-44e6246d21e6)

### Inferences
- **CFB directory entry layout** (spec knowledge from MS-CFB §2.6, not re-verified this session). Each entry is 128 bytes:

  | Offset | Size | Field |
  |---|---|---|
  | 0 | 64 | Name, UTF-16LE, null-terminated |
  | 64 | 2 (u16) | Name length in bytes, including the terminator |
  | 66 | 1 | Object type: 1 = storage, 2 = stream, 5 = root |
  | 67 | 1 | Color flag |
  | 68 / 72 / 76 | 4 each | Left sibling / right sibling / child IDs |
  | 80 | 16 | CLSID (matches the +80 that @file-type/cfbf uses) |
  | 84–99 | | State bits |
  | 100–115 | | Timestamps |
  | 116 | 4 | Starting sector |
  | 120 | 8 | Stream size |

- **Stream-name algorithm:** read the sector at `512 + dirStart * sectorSize` (512 or 4096 bytes, which gives 4 or 32 entries) and decode the names.
  - In practice the top-level entries are almost always in the first directory sector.
  - A fully correct implementation follows the FAT chain of the directory stream. That needs the DIFAT, which is in the header for files with up to 109 FAT sectors, plus reading FAT sectors.
  - The SheetJS `cfb` npm package implements this fully (spec knowledge, not re-verified this session).
- **Stream names and the verdicts they imply** (spec knowledge from MS-DOC, MS-XLS, MS-PPT and MS-OFFCRYPTO, not re-verified this session):
  - `WordDocument` (plus `1Table`/`0Table`) → DOC
  - `Workbook` (BIFF8) or `Book` (BIFF5/Excel 5-95) → XLS
  - `PowerPoint Document` (plus `Current User`) → PPT
  - `EncryptionInfo` + `EncryptedPackage` + `\x06DataSpaces` storage → **encrypted OOXML**. The inner type cannot be determined without decryption, so fall back to the file extension and show a password prompt. `EncryptionInfo` begins with a version pair: 3.2 or 4.2 = Standard encryption, 4.4 = Agile (XML descriptor), 3.3 / 4.3 = Extensible.
  - `__properties_version1.0` + `__substg1.0_*` → Outlook .msg
  - `Book` + `Workbook` both absent but `\x05SummaryInformation` present → some other OLE document
- **Encrypted legacy binaries.** These are not exposed as separate streams. Check the `fEncrypted` bit in the FIB of the `WordDocument` stream, or a `FilePass` record in the XLS `Workbook` stream (spec knowledge, not re-verified this session). For a viewer, it is usually enough to report "DOC" and let the parser raise the password error.
- **Encrypted ZIP (non-Office).** General-purpose flag bit 0 is set in the local or central header. file-type treats "Encrypted ZIP" as a recoverable error. — [file-type zip.js](https://github.com/sindresorhus/file-type/blob/main/source/detectors/zip.js)
- **ODF encryption.** ODF stays a ZIP; encryption shows up as `<manifest:encryption-data>` elements in `META-INF/manifest.xml`. [ODF Part 2](https://docs.oasis-open.org/office/OpenDocument/v1.3/os/part2-packages/OpenDocument-v1.3-os-part2-packages.html) says the manifest holds "the information needed to decrypt encrypted files". To detect a password-protected ODT, inflate the manifest and search for `encryption-data`.
- The CLSID approach can fail when writers (some non-Microsoft tools) leave the root CLSID null. Use the stream-name check as a fallback.

### Gaps
- I did not fetch MS-CFB §2.6 (directory entry) or MS-OFFCRYPTO §2.1.1 / §2.3.4.x pages with the exact version numbers and `EncryptedPackage` naming. These are listed as spec knowledge.
- I found no measurement of how often root CLSIDs are null in the wild.

---

## Q4. Text-based sniffing: HTML, XML, SVG, JSON, CSV, Markdown and plain text; encoding; binary vs text

### Takeaway
First decide binary vs text with the WHATWG "binary data byte" set over the first 1445 bytes, adjusted for BOMs and UTF-16. Then decode and classify by leading structure, in order:
1. BOM / encoding
2. `<?xml` → XML, then look for an `<svg` root
3. HTML tag patterns
4. JSON (starts with `{` or `[` and parses)
5. CSV/TSV (consistent delimiter counts across lines)
6. Markdown (heuristic token score)
7. Plain text

Text formats have no signatures, so the extension or Content-Type usually carries more weight than sniffing for CSV and Markdown.

### Cited Findings
- **Binary data bytes:** 0x00–0x08, 0x0B, 0x0E–0x1A, 0x1C–0x1F. — [WHATWG MIME Sniffing §3](https://mimesniff.spec.whatwg.org/)
- **Resource header:** read until end of resource, 1445 bytes, or a reasonable timeout. — [WHATWG §5.2](https://mimesniff.spec.whatwg.org/)
- **HTML patterns.** Case-insensitive (mask `DF` on letter bytes), after skipping leading whitespace, each followed by a "tag-terminating byte" (space or `>`): `<!DOCTYPE HTML`, `<HTML`, `<HEAD`, `<SCRIPT`, `<IFRAME`, `<H1`, `<DIV`, `<FONT`, `<TABLE`, `<A`, `<STYLE`, `<TITLE`, `<B`, `<BODY`, `<BR`, `<P`, `<!--` → text/html. `<?xml` → text/xml. — [WHATWG §7.1](https://mimesniff.spec.whatwg.org/)
- **BOM rules (unknown-type algorithm):**
  - `FE FF ?? ??` → text/plain (UTF-16BE)
  - `FF FE ?? ??` → text/plain (UTF-16LE)
  - `EF BB BF ??` → text/plain (UTF-8)

  If no pattern matches and there are no binary data bytes → text/plain; otherwise → application/octet-stream. — [WHATWG §7.1](https://mimesniff.spec.whatwg.org/)
- **Mislabeled binary algorithm:**
  - A leading `FE FF` / `FF FE` (2 bytes) or `EF BB BF` (3 bytes) → text/plain.
  - No binary bytes → text/plain.
  - Otherwise → application/octet-stream.

  It "must never produce a scriptable MIME type". — [WHATWG §7.2](https://mimesniff.spec.whatwg.org/)
- file-type explicitly does not cover text formats. CSV and SVG requests "won't be accepted". A separate `@file-type/xml` plugin (v1.2.0, MIT) detects SVG and other XML-based types. — [file-type README](https://github.com/sindresorhus/file-type), [npm @file-type/xml](https://www.npmjs.com/package/@file-type/xml)

### Inferences
- **Note on the WHATWG binary-byte test for a document viewer:** NUL (0x00) is binary, so UTF-16 text without a BOM fails the test. Add a heuristic: if roughly 40% or more of the even (or odd) bytes are 0x00 and the other positions are mostly ASCII, treat the content as UTF-16LE (or BE) text.
- **Encoding pipeline:**
  1. BOM: `EF BB BF` = UTF-8, `FF FE` = UTF-16LE, `FE FF` = UTF-16BE. Check for `FF FE 00 00` first, which is UTF-32LE.
  2. Try `new TextDecoder('utf-8', {fatal: true})` on the sample. Trim up to 3 trailing bytes so a cut multibyte sequence doesn't throw.
  3. On failure, fall back to `windows-1252`, or a charset from Content-Type or `<meta charset>`.

  `TextDecoder` supports the full WHATWG Encoding label set in all modern browsers (spec knowledge, not re-verified this session). A JS port of jschardet or chardet can guess legacy encodings when needed.
- **Classification order** after decoding, trimmed of a BOM and leading whitespace:
  1. **XML / SVG.** Starts with `<?xml`, or with `<svg`. Also an XML prolog or comments followed by `<!DOCTYPE svg` or `<svg`. Detect SVG by finding the first element name: skip `<?…?>`, `<!--…-->` and `<!DOCTYPE…>`, then check whether the root local-name is `svg` (optionally checking the `http://www.w3.org/2000/svg` namespace). Other roots → generic XML (or RSS/Atom if the root is `rss` or `feed`). For full certainty, use `DOMParser` with `'image/svg+xml'` and look for a `parsererror` element.
  2. **HTML.** WHATWG patterns (above), or a `<!doctype html` / `<html` anywhere within the first 1 KB.
  3. **JSON.** The first non-whitespace character is `{` or `[`, and `JSON.parse` succeeds on the whole text (or on the sample, if a truncated sample ends inside a value). For large files, use a streaming tokenizer, or accept "looks like JSON" when the first 1–4 KB contains balanced key-quote-colon structure. NDJSON: every non-empty line parses on its own.
  4. **CSV / TSV.** Take up to about 20 lines, ignoring line breaks inside double quotes. For each candidate delimiter (`,` `\t` `;` `|`), count occurrences per line outside quotes. Choose the delimiter whose count is ≥ 1 and has the lowest variance, ideally identical on all lines. Tie-break: tab beats comma beats semicolon. This mirrors Python's `csv.Sniffer` and PapaParse's `guessDelimiter` (spec knowledge, not re-verified this session; PapaParse tries `[',', '\t', '|', ';', RECORD_SEP, UNIT_SEP]` and picks the delimiter with the most consistent field counts). Require at least 2 lines and at least 2 fields.
  5. **Markdown.** No signature exists. Score it on line-anchored regexes: `^#{1,6} `, `^[-*+] `, `^\d+\. `, `^> `, fenced code with three backticks, `\[text\]\(url\)`, `^\|.*\|$` table rows, `^---$` front matter. Use a threshold such as ≥ 2 distinct features or ≥ 5% of lines. Prefer the `.md` extension, or the `text/markdown` Content-Type, when present.
  6. **RTF** is ASCII but has a signature (`{\rtf`). Check it before the text classifiers.
  7. Otherwise → text/plain.
- **Never execute sniffed HTML or SVG as a document in the viewer's origin.** Render it in a sandboxed iframe, or sanitize it. This follows the WHATWG rule that mislabeled-binary sniffing must never yield scriptable types.

### Gaps
- I did not fetch PapaParse source in this session to quote `guessDelimiter` exactly.
- I found no maintained, widely adopted browser library dedicated to Markdown detection. Heuristics seem to be the norm.

---

## Q5. Signal precedence and sniffing only the first N bytes of a remote file

### Takeaway
Recommended precedence:
1. An explicit user or API override.
2. Structural magic-byte detection, when it gives a definite container or binary verdict.
3. The Content-Type header, if specific and not generic (`application/octet-stream`, `binary/octet-stream`, `application/zip` and `text/plain` are generic or weak).
4. The file extension.
5. Text heuristics.

Use the extension or Content-Type to refine weak magic results. Examples:
- generic `cfb` + `.msg`
- `zip` + `.xlsm` when only the directory fallback ran
- encrypted CFB + `.xlsx` → "encrypted Excel"
- text/plain + `.csv` / `.md`

For remote files, request `Range: bytes=0-4099`. A single range is CORS-safelisted, so it causes no preflight. Handle a 200 response by aborting the stream after N bytes.

### Cited Findings
- file-type describes its result as a best-effort hint based on magic numbers that does not guarantee validity. It recommends a size limit and a worker with a timeout for untrusted input. — [file-type README](https://github.com/sindresorhus/file-type)
- file-type's stream API defaults to `sampleSize` 4100. Tokenizer-based reads (`fileTypeFromBlob`, `fileTypeFromStream`) fetch only the bytes they need. — [file-type README](https://github.com/sindresorhus/file-type)
- **Range and CORS.** "The `Range` header is a CORS-safelisted request header when the value is a single byte range", so it causes no preflight. Servers reply `206 Partial Content`, or `416` for invalid ranges. "A server that doesn't support range requests may ignore the Range header and return the whole resource with a 200 status code." — [MDN Range](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Range)

### Inferences
- **Remote sniff pseudo-code:**
  ```ts
  async function headBytes(url: string, n = 4100, signal?: AbortSignal) {
    const ctrl = new AbortController();
    const res = await fetch(url, { headers: { Range: `bytes=0-${n - 1}` }, signal: signal ?? ctrl.signal });
    const reader = res.body!.getReader();
    const out = new Uint8Array(n); let len = 0;
    while (len < n) {
      const { value, done } = await reader.read();
      if (done) break;
      const take = Math.min(value.length, n - len);
      out.set(value.subarray(0, take), len); len += take;
    }
    reader.cancel(); ctrl.abort(); // stops a 200 full-body download
    return { bytes: out.subarray(0, len), status: res.status,
             contentType: res.headers.get('content-type'),
             total: parseContentRangeTotal(res.headers.get('content-range')) };
  }
  ```
- **The tail of a ZIP (EOCD):** use `Range: bytes=-65557`, a suffix range. Then fetch the central directory and the target entry with explicit ranges.
- **CORS headers.** To read `Content-Range` / `Content-Length` cross-origin, the server must send `Access-Control-Expose-Headers` (spec knowledge, not re-verified this session). If the total size is unknown, the tail cannot be fetched. Fall back to forward scanning of local headers, as file-type does, or to a full download.
- **Local `File` / `Blob`:** use `await blob.slice(0, 4100).arrayBuffer()` and `blob.slice(size - 65557)`. This is random-access and free, so the central-directory strategy is ideal here.
- **Content-Type rules.**
  - Strip parameters (`; charset=`) but keep charset as an encoding hint.
  - Treat `application/octet-stream`, `application/x-download`, `binary/octet-stream`, `application/zip` (for OOXML) and `application/x-zip-compressed` as non-authoritative.
  - Honour `X-Content-Type-Options: nosniff` only for security decisions (for example, never render as HTML). For format detection it is safe to sniff anyway.
- **Extension mapping:** `mime` (v4.1.2, MIT, 11.5 KB gzipped) maps extensions to MIME types. Its database is large, so the viewer may prefer a hand-written table of its about 30 supported extensions.
- **Conflict policy:** if magic says PDF but the extension says `.docx`, trust the magic bytes (renamed file). If magic says ZIP-generic and the extension is OOXML, try OOXML parsing. If magic is CFB-encrypted, show a password UI labelled with the extension's type.

### Gaps
- I did not verify behaviour of specific CDNs (S3, GCS, Azure Blob) around Range and CORS exposure in this session.

---

## Q6. Best maintained libraries as of late 2026 (license and size)

### Takeaway
**file-type v22.3.0** (MIT, released 2026-10-29) is the most complete and actively maintained detector. It is ESM-only, Node ≥ 22 per engines, works in browsers via `fileTypeFromBlob` / `fileTypeFromBuffer` / `fileTypeFromStream`, and is about 20 KB gzipped. Add `@file-type/cfbf` for DOC/XLS/PPT and `@file-type/xml` for SVG.

**magic-bytes.js** (MIT, about 4 KB gzipped) is a lighter, synchronous, signature-only alternative. It does not parse inside ZIP. For a document viewer, a small custom detector (about 300–500 lines) built on the patterns above is a reasonable alternative to pulling in file-type.

### Cited Findings
- **file-type v22.3.0**
  - Released 2026-10-29; npm metadata modified 2026-11-16. MIT. Unpacked size 137 KB.
  - Dependencies: `strtok3`, `token-types`, `@tokenizer/inflate`, `uint8array-extras`. `engines.node >=22`. ESM-only.
  - Bundlephobia: 70.1 KB minified / 19.9 KB gzipped.
  - Sources: [GitHub releases API / package.json](https://github.com/sindresorhus/file-type), [npm](https://www.npmjs.com/package/file-type), [bundlephobia](https://bundlephobia.com/package/file-type@22.3.0)
- **file-type APIs:** `fileTypeFromBuffer` (Uint8Array/ArrayBuffer), `fileTypeFromBlob` (streams the Blob), `fileTypeFromStream` (web ReadableStream). `fileTypeFromFile` is Node-only. Supports docx, pptx, xlsx, odt, cfb, pdf, rtf, epub, heic and avif. — [file-type README](https://github.com/sindresorhus/file-type)
- **@file-type/cfbf v0.2.2:** MIT, by Borewit. Dependencies: `sax`, `strtok3`, `win-guid`. — [npm](https://www.npmjs.com/package/@file-type/cfbf)
- **@file-type/xml v1.2.0:** MIT. — [npm](https://www.npmjs.com/package/@file-type/xml)
- **magic-bytes.js v1.13.1:** MIT. 20.9 KB minified / 4.0 KB gzipped. Repo LarsKoelpin/magic-bytes, last push 2026-07-24, about 167 stars. — [npm](https://www.npmjs.com/package/magic-bytes.js), [GitHub](https://github.com/LarsKoelpin/magic-bytes), [bundlephobia](https://bundlephobia.com/package/magic-bytes.js@1.13.1)
- **ZIP libraries** (bundlephobia minified / gzipped):

  | Library | Version | License | Size | Last activity |
  |---|---|---|---|---|
  | fflate | 0.8.3 | MIT | 32.0 / 12.1 KB | repo last push 2026-05-16 |
  | @zip.js/zip.js | 2.25.0 | BSD-3-Clause | 220 / 92 KB | last push 2026-11-17 |
  | JSZip | 3.10.2 | MIT OR GPL-3.0-or-later | 96.7 / 28.4 KB | npm metadata modified 2026-09-08 |

  — [npm registry](https://www.npmjs.com/), [bundlephobia](https://bundlephobia.com/)
- **mime v4.1.2:** MIT. 39.6 / 11.5 KB. — [npm](https://www.npmjs.com/package/mime), [bundlephobia](https://bundlephobia.com/package/mime@4.1.2)

### Inferences
- **The bundlephobia file-type figure is probably an upper bound.** It measures the whole default export, including Node `fs` code paths that browser bundlers drop through the `exports` conditions. Treat about 20 KB gzipped as an upper bound.
- **Why file-type fits a document viewer:**
  - It is the only library here that inspects ZIP contents and reports docx/xlsx/pptx/xlsm/odt/epub correctly.
  - It handles truncated input and has hardened limits against untrusted input.
- **Where file-type falls short:**
  - It scans local headers forward instead of reading the central directory. A huge `[Content_Types].xml`, or one that comes late, can fall back to directory-name guessing (losing xlsm vs xlsx), or miss.
  - It doesn't detect text formats.
  - Encrypted OOXML shows up only as `cfb`. With @file-type/cfbf it gets no match, because the root CLSID is not Office's. So encrypted-OOXML detection must be custom (Q3).
- **When to choose magic-bytes.js:** when you only need offset-0 signatures (images, PDF, "zip", "cfb") synchronously in a few KB, then layer your own ZIP and CFB inspection on top.
- **Suggested architecture for the viewer:**
  1. Sniff the first 4100 bytes with a custom signature table, or magic-bytes.js.
  2. If ZIP → inspect the central directory (custom code with fflate or `DecompressionStream`).
  3. If CFB → inspect the directory sector (custom code).
  4. If text → apply the Q4 pipeline.
  5. Combine with Content-Type, extension and override using the Q5 precedence.

  This keeps detection under about 10 KB and reuses the ZIP inflater the OOXML renderers need anyway.

### Gaps
- I did not measure a tree-shaken browser build of file-type with esbuild.
- I did not check maintenance status of the npm `cfb` package (SheetJS) or of `@file-type/cfbf`'s GitHub repo activity.
