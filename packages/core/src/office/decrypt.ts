/**
 * Password-protected Office files (MS-OFFCRYPTO). An encrypted .docx/.xlsx/.pptx is a CFB container
 * with an `EncryptionInfo` stream (how the key is derived) and an `EncryptedPackage` stream (the real
 * ZIP, encrypted). Supported: Agile encryption (Office 2010 and later; SHA-1/256/384/512 with AES)
 * and Standard encryption (Office 2007; SHA-1 with AES-ECB). AES runs on Web Crypto; the password
 * hashing loop runs on our own synchronous hashes.
 */
import { readCfb } from '../cfb/reader';
import { hash, HASH_SIZES, type HashName } from '../crypto/hash';
import { attr, element, elements, parseXml } from '../xml/parse';

export class WrongPasswordError extends Error {
  constructor() {
    super('The password is incorrect.');
    this.name = 'WrongPasswordError';
  }
}

export class UnsupportedEncryptionError extends Error {
  constructor(what: string) {
    super(`This file uses ${what}, which can't be opened in the browser yet.`);
    this.name = 'UnsupportedEncryptionError';
  }
}

// ---------- small helpers ----------

const utf16le = (s: string) => {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    out[i * 2] = s.charCodeAt(i) & 0xff;
    out[i * 2 + 1] = s.charCodeAt(i) >> 8;
  }
  return out;
};
const u32le = (n: number) => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
const base64 = (s: string) => Uint8Array.from(atob(s.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
/** Truncate, or pad with `fill`, to `n` bytes. */
const fit = (b: Uint8Array, n: number, fill = 0x36) => {
  if (b.length >= n) return b.slice(0, n);
  const out = new Uint8Array(n).fill(fill);
  out.set(b);
  return out;
};

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new UnsupportedEncryptionError('encryption that needs Web Crypto (only available on HTTPS pages or localhost)');
  return s;
}

/**
 * AES-CBC decryption of data that is not PKCS#7-padded (Office pads with zeros). Web Crypto only
 * does padded CBC, so a block holding valid padding is encrypted and appended first.
 */
async function aesCbc(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const body = data.subarray(0, data.length - (data.length % 16));
  if (!body.length) return new Uint8Array(0);
  const k = await subtle().importKey('raw', key as BufferSource, 'AES-CBC', false, ['encrypt', 'decrypt']);
  const pad = new Uint8Array(await subtle().encrypt({ name: 'AES-CBC', iv: body.subarray(body.length - 16) as BufferSource }, k, new Uint8Array(0)));
  return new Uint8Array(await subtle().decrypt({ name: 'AES-CBC', iv: iv as BufferSource }, k, concat(body, pad.subarray(0, 16)) as BufferSource));
}

/** AES-ECB through CBC with a zero IV: block i of the CBC output is D(Cᵢ) ⊕ Cᵢ₋₁, so undo the XOR. */
async function aesEcb(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const out = await aesCbc(key, new Uint8Array(16), data);
  for (let i = out.length - 1; i >= 16; i--) out[i]! ^= data[i - 16]!;
  return out;
}

/** The package stream starts with its real size (uint64, little-endian). */
function packageSize(pkg: Uint8Array): number {
  const v = new DataView(pkg.buffer, pkg.byteOffset, pkg.byteLength);
  return v.getUint32(0, true) + v.getUint32(4, true) * 2 ** 32;
}

// ---------- Agile (Office 2010+) ----------

const BLOCK_VERIFIER_INPUT = new Uint8Array([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]);
const BLOCK_VERIFIER_VALUE = new Uint8Array([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]);
const BLOCK_KEY = new Uint8Array([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]);
const SEGMENT = 4096;

function hashName(name: string | undefined): HashName {
  const n = (name ?? 'SHA1').toUpperCase().replace('-', '');
  if (n === 'SHA1') return 'SHA-1';
  if (n === 'SHA256') return 'SHA-256';
  if (n === 'SHA384') return 'SHA-384';
  if (n === 'SHA512') return 'SHA-512';
  throw new UnsupportedEncryptionError(`the ${name} hash`);
}

async function decryptAgile(xml: string, pkg: Uint8Array, password: string): Promise<Uint8Array> {
  const doc = parseXml(xml);
  const keyData = element(doc, 'keyData');
  const encryptor = elements(element(doc, 'keyEncryptors'), 'keyEncryptor').find((k) => (attr(k, 'uri') ?? '').endsWith('/password'));
  const ek = element(encryptor, 'encryptedKey');
  if (!keyData || !ek) throw new UnsupportedEncryptionError('a key encryptor other than a password (e.g. a certificate)');
  for (const el of [keyData, ek]) {
    if ((attr(el, 'cipherAlgorithm') ?? 'AES') !== 'AES') throw new UnsupportedEncryptionError(`the ${attr(el, 'cipherAlgorithm')} cipher`);
    if ((attr(el, 'cipherChaining') ?? 'ChainingModeCBC') !== 'ChainingModeCBC') throw new UnsupportedEncryptionError(`${attr(el, 'cipherChaining')} chaining`);
  }

  // Password → key-encryption keys.
  const h = hashName(attr(ek, 'hashAlgorithm'));
  const salt = base64(attr(ek, 'saltValue') ?? '');
  const spin = Number(attr(ek, 'spinCount') ?? 100000);
  if (!(spin >= 0 && spin <= 10_000_000)) throw new UnsupportedEncryptionError('an unusual spin count');
  const keyBytes = Number(attr(ek, 'keyBits') ?? 256) / 8;
  let hn = hash(h, salt, utf16le(password));
  const iter = new Uint8Array(4 + HASH_SIZES[h]);
  for (let i = 0; i < spin; i++) {
    iter.set(u32le(i), 0);
    iter.set(hn, 4);
    hn = hash(h, iter);
  }
  const derive = (block: Uint8Array) => fit(hash(h, hn, block), keyBytes);

  // Check the password with the verifier pair before touching the package.
  const verifierInput = await aesCbc(derive(BLOCK_VERIFIER_INPUT), salt, base64(attr(ek, 'encryptedVerifierHashInput') ?? ''));
  const verifierHash = await aesCbc(derive(BLOCK_VERIFIER_VALUE), salt, base64(attr(ek, 'encryptedVerifierHashValue') ?? ''));
  const saltSize = Number(attr(ek, 'saltSize') ?? salt.length);
  if (!equal(hash(h, verifierInput.subarray(0, saltSize)), verifierHash.subarray(0, HASH_SIZES[h]))) throw new WrongPasswordError();

  const secretKey = (await aesCbc(derive(BLOCK_KEY), salt, base64(attr(ek, 'encryptedKeyValue') ?? ''))).subarray(0, keyBytes);

  // The package: 4096-byte segments, each CBC-encrypted with IV = H(keySalt + segment index).
  const dataHash = hashName(attr(keyData, 'hashAlgorithm'));
  const dataSalt = base64(attr(keyData, 'saltValue') ?? '');
  const blockSize = Number(attr(keyData, 'blockSize') ?? 16);
  const size = packageSize(pkg);
  const body = pkg.subarray(8);
  const ivOf = (i: number) => fit(hash(dataHash, dataSalt, u32le(i)), blockSize);
  // Decrypt everything in one call as if it were one CBC stream, then fix the first block of each
  // segment, which used the segment's own IV instead of the previous ciphertext block.
  const out = await aesCbc(secretKey, ivOf(0), body);
  for (let s = 1; s * SEGMENT < out.length; s++) {
    const iv = ivOf(s);
    const at = s * SEGMENT;
    for (let i = 0; i < 16; i++) out[at + i]! ^= body[at - 16 + i]! ^ iv[i]!;
  }
  return out.subarray(0, Math.min(size, out.length));
}

// ---------- Standard (Office 2007) ----------

async function decryptStandard(info: Uint8Array, pkg: Uint8Array, password: string): Promise<Uint8Array> {
  const v = new DataView(info.buffer, info.byteOffset, info.byteLength);
  const headerSize = v.getUint32(8, true);
  const header = 12;
  const algId = v.getUint32(header + 8, true);
  const algHash = v.getUint32(header + 12, true);
  const keyBits = v.getUint32(header + 16, true);
  if (algId === 0x6801) throw new UnsupportedEncryptionError('RC4 encryption');
  if (![0x660e, 0x660f, 0x6610].includes(algId)) throw new UnsupportedEncryptionError(`cipher 0x${algId.toString(16)}`);
  if (algHash !== 0 && algHash !== 0x8004) throw new UnsupportedEncryptionError(`hash 0x${algHash.toString(16)}`);

  const verifier = header + headerSize;
  const saltSize = v.getUint32(verifier, true);
  const salt = info.slice(verifier + 4, verifier + 4 + saltSize);
  const encVerifier = info.slice(verifier + 4 + saltSize, verifier + 20 + saltSize);
  const verifierHashSize = v.getUint32(verifier + 20 + saltSize, true);
  const encVerifierHash = info.slice(verifier + 24 + saltSize, verifier + 24 + saltSize + 32);

  // Key derivation (MS-OFFCRYPTO 2.3.4.7): 50,000 SHA-1 rounds, then the CryptDeriveKey expansion.
  let hn = hash('SHA-1', salt, utf16le(password));
  const iter = new Uint8Array(24);
  for (let i = 0; i < 50000; i++) {
    iter.set(u32le(i), 0);
    iter.set(hn, 4);
    hn = hash('SHA-1', iter);
  }
  const final = hash('SHA-1', hn, u32le(0));
  const x = (fill: number) => {
    const buf = new Uint8Array(64).fill(fill);
    for (let i = 0; i < final.length; i++) buf[i]! ^= final[i]!;
    return hash('SHA-1', buf);
  };
  const key = concat(x(0x36), x(0x5c)).subarray(0, (keyBits || 128) / 8);

  const plainVerifier = await aesEcb(key, encVerifier);
  const plainHash = await aesEcb(key, encVerifierHash);
  if (!equal(hash('SHA-1', plainVerifier), plainHash.subarray(0, verifierHashSize))) throw new WrongPasswordError();

  const size = packageSize(pkg);
  const out = await aesEcb(key, pkg.subarray(8));
  return out.subarray(0, Math.min(size, out.length));
}

// ---------- entry points ----------

/** True for a CFB container holding an encrypted OOXML package. */
export function isEncryptedOffice(bytes: Uint8Array): boolean {
  try {
    const names = new Set(readCfb(bytes).entries.map((e) => e.name));
    return names.has('EncryptionInfo') && names.has('EncryptedPackage');
  } catch {
    return false;
  }
}

/**
 * Decrypt a password-protected .docx/.xlsx/.pptx and return the plain package (a ZIP), which the
 * normal parsers then read. Throws `WrongPasswordError` for a bad password.
 */
export async function decryptOffice(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const cfb = readCfb(bytes);
  const info = cfb.stream('EncryptionInfo');
  const pkg = cfb.stream('EncryptedPackage');
  if (!info || !pkg || info.length < 8 || pkg.length < 8) throw new Error('This is not a password-protected Office file.');
  const v = new DataView(info.buffer, info.byteOffset, info.byteLength);
  const major = v.getUint16(0, true);
  const minor = v.getUint16(2, true);
  if (major === 4 && minor === 4) {
    const xml = new TextDecoder('utf-8').decode(info.subarray(8));
    return decryptAgile(xml, pkg, password);
  }
  if ((major === 3 || major === 4) && minor === 2) return decryptStandard(info, pkg, password);
  if (minor === 3) throw new UnsupportedEncryptionError('extensible encryption');
  throw new UnsupportedEncryptionError(`encryption version ${major}.${minor}`);
}
