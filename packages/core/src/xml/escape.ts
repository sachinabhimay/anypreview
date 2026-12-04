// Characters XML 1.0 cannot hold (control characters other than tab and line breaks).
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;

/** Text for an XML element's content: characters XML cannot hold are dropped, markup is escaped. */
export const escapeXmlText = (s: string) => s.replace(INVALID_XML, '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
