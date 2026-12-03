---
'@anypreview/react': minor
---

PDF forms (experimental): with `edit` on, PDFs with fillable fields (AcroForm) show them as inputs that can be filled in, in Viewing mode too. Each change is one undo step; Save writes the values as an incremental update with pdf.js, so the original bytes stay unchanged (and saving with every change undone returns the original file). XFA-only forms and PDFs read in pieces from a URL are not editable.
