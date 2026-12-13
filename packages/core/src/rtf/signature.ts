/** Is this an RTF file (`{\rtf`)? Apart from the parser, so asking does not load it. */
export function isRtf(bytes: Uint8Array): boolean {
  let i = 0;
  // Allow a UTF-8 BOM or leading whitespace.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0d || bytes[i] === 0x0a || bytes[i] === 0x09)) i++;
  return bytes[i] === 0x7b && bytes[i + 1] === 0x5c && bytes[i + 2] === 0x72 && bytes[i + 3] === 0x74 && bytes[i + 4] === 0x66;
}
