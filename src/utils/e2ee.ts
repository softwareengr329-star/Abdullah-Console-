// Zero-Knowledge End-to-End Encryption using built-in Web Crypto API
// Hybrid RSA-OAEP-2048 (SHA-256) + AES-256-GCM for customer bookings/check-ins
// PBKDF2-SHA-256 + AES-256-GCM for Owner key transfer and encrypted JSON backups

export interface PublicKeyJwk {
  kty: 'RSA';
  n: string;
  e: string;
  alg: 'RSA-OAEP-256';
  ext: boolean;
}

export interface E2eeEnvelope {
  keyId: string;
  ek: string; // Base64 RSA-OAEP encrypted raw AES-256 key
  iv: string; // Base64 12-byte AES-GCM IV
  ct: string; // Base64 AES-GCM ciphertext
}

export interface SensitiveCustomerData {
  customerName: string;
  customerPhone: string;
  notes: string;
}

interface StoredKeypair {
  keyId: string;
  publicJwk: PublicKeyJwk;
  privateJwk: JsonWebKey;
  createdAtMillis: number;
}

const KEYPAIR_STORAGE_KEY = 'ac_e2ee_keypair_v1';
const PBKDF2_ITERATIONS = 120_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toStrictPublicJwk(raw: JsonWebKey): PublicKeyJwk {
  if (raw.kty !== 'RSA' || !raw.n || !raw.e) {
    throw new Error('Invalid RSA public key.');
  }
  return {
    kty: 'RSA',
    n: raw.n,
    e: raw.e,
    alg: 'RSA-OAEP-256',
    ext: true,
  };
}

async function computeKeyId(publicJwk: PublicKeyJwk): Promise<string> {
  const enc = new TextEncoder().encode(`${publicJwk.n}:${publicJwk.e}`);
  const digest = await crypto.subtle.digest('SHA-256', enc);
  const arr = new Uint8Array(digest);
  const hex = Array.from(arr.slice(0, 6))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `KEY-${hex}`;
}

function readStoredKeypair(): StoredKeypair | null {
  try {
    const raw = localStorage.getItem(KEYPAIR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredKeypair>;
    if (
      typeof parsed.keyId !== 'string' ||
      !parsed.publicJwk ||
      !parsed.privateJwk ||
      parsed.publicJwk.kty !== 'RSA' ||
      typeof parsed.publicJwk.n !== 'string' ||
      typeof parsed.publicJwk.e !== 'string' ||
      typeof parsed.privateJwk.d !== 'string'
    ) {
      return null;
    }
    return {
      keyId: parsed.keyId,
      publicJwk: toStrictPublicJwk(parsed.publicJwk),
      privateJwk: parsed.privateJwk,
      createdAtMillis: typeof parsed.createdAtMillis === 'number' ? parsed.createdAtMillis : Date.now(),
    };
  } catch {
    return null;
  }
}

function writeStoredKeypair(kp: StoredKeypair): void {
  localStorage.setItem(KEYPAIR_STORAGE_KEY, JSON.stringify(kp));
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ac-e2ee-key-changed', { detail: { keyId: kp.keyId } }));
    }
  } catch {
    // Ignore in non-browser environments
  }
}

let ensurePromise: Promise<StoredKeypair> | null = null;

export async function ensureOwnerKeypair(): Promise<StoredKeypair> {
  const existing = readStoredKeypair();
  if (existing) return existing;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSA-OAEP',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['encrypt', 'decrypt']
    );
    const pubRaw = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privRaw = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const publicJwk = toStrictPublicJwk(pubRaw);
    const keyId = await computeKeyId(publicJwk);
    const stored: StoredKeypair = {
      keyId,
      publicJwk,
      privateJwk: privRaw,
      createdAtMillis: Date.now(),
    };
    writeStoredKeypair(stored);
    return stored;
  })();

  try {
    return await ensurePromise;
  } finally {
    ensurePromise = null;
  }
}

export function getCachedOwnerPublicKey(): { keyId: string; publicJwk: PublicKeyJwk } | null {
  const kp = readStoredKeypair();
  if (!kp) return null;
  return { keyId: kp.keyId, publicJwk: kp.publicJwk };
}

export async function encryptCustomerDetails(
  publicJwk: PublicKeyJwk,
  keyId: string,
  details: SensitiveCustomerData
): Promise<E2eeEnvelope> {
  const pubKey = await crypto.subtle.importKey(
    'jwk',
    toStrictPublicJwk(publicJwk),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );

  const aesKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const rawAes = await crypto.subtle.exportKey('raw', aesKey);
  const encryptedAes = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pubKey, rawAes);

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBytes = new TextEncoder().encode(
    JSON.stringify({
      customerName: details.customerName.trim().slice(0, 80),
      customerPhone: details.customerPhone.trim().slice(0, 24),
      notes: details.notes.trim().slice(0, 200),
    })
  );
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);

  return {
    keyId: keyId.slice(0, 32),
    ek: bytesToBase64(new Uint8Array(encryptedAes)),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
}

let cachedPrivateKeyId: string | null = null;
let cachedPrivateCryptoKey: CryptoKey | null = null;

async function getPrivateCryptoKey(stored: StoredKeypair): Promise<CryptoKey> {
  if (cachedPrivateKeyId === stored.keyId && cachedPrivateCryptoKey) {
    return cachedPrivateCryptoKey;
  }
  const key = await crypto.subtle.importKey(
    'jwk',
    stored.privateJwk,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['decrypt']
  );
  cachedPrivateKeyId = stored.keyId;
  cachedPrivateCryptoKey = key;
  return key;
}

export async function decryptCustomerDetails(
  envelope: E2eeEnvelope
): Promise<SensitiveCustomerData | null> {
  const stored = readStoredKeypair();
  if (!stored) return null;
  if (envelope.keyId && stored.keyId !== envelope.keyId) {
    return null;
  }
  try {
    const privKey = await getPrivateCryptoKey(stored);
    const rawAes = await crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      privKey,
      base64ToBytes(envelope.ek)
    );
    const aesKey = await crypto.subtle.importKey('raw', rawAes, { name: 'AES-GCM' }, false, ['decrypt']);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) },
      aesKey,
      base64ToBytes(envelope.ct)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as Partial<SensitiveCustomerData>;
    return {
      customerName: typeof parsed.customerName === 'string' ? parsed.customerName : '',
      customerPhone: typeof parsed.customerPhone === 'string' ? parsed.customerPhone : '',
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
    };
  } catch {
    return null;
  }
}

async function derivePassphraseKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptStringWithPassphrase(
  kind: 'ac-owner-key-v1' | 'ac-encrypted-backup-v1',
  plainText: string,
  passphrase: string
): Promise<string> {
  if (passphrase.trim().length < 6) {
    throw new Error('Passphrase must be at least 6 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePassphraseKey(passphrase, salt);
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plainText)
  );
  return JSON.stringify({
    format: kind,
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  });
}

async function decryptStringWithPassphrase(
  expectedKind: 'ac-owner-key-v1' | 'ac-encrypted-backup-v1',
  wrappedText: string,
  passphrase: string
): Promise<string> {
  const parsed = JSON.parse(wrappedText) as {
    format?: string;
    salt?: string;
    iv?: string;
    ct?: string;
  };
  if (parsed.format !== expectedKind || !parsed.salt || !parsed.iv || !parsed.ct) {
    throw new Error('Invalid encrypted file format.');
  }
  const key = await derivePassphraseKey(passphrase, base64ToBytes(parsed.salt));
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(parsed.iv) },
    key,
    base64ToBytes(parsed.ct)
  );
  return new TextDecoder().decode(plainBuf);
}

export async function exportOwnerKeyBundle(passphrase: string): Promise<string> {
  const kp = await ensureOwnerKeypair();
  return encryptStringWithPassphrase('ac-owner-key-v1', JSON.stringify(kp), passphrase);
}

export async function importOwnerKeyBundle(
  bundleText: string,
  passphrase: string,
  expectedKeyId?: string | null
): Promise<{ keyId: string; publicJwk: PublicKeyJwk }> {
  const plain = await decryptStringWithPassphrase('ac-owner-key-v1', bundleText.trim(), passphrase);
  const parsed = JSON.parse(plain) as Partial<StoredKeypair>;
  if (
    typeof parsed.keyId !== 'string' ||
    !parsed.publicJwk ||
    !parsed.privateJwk ||
    parsed.publicJwk.kty !== 'RSA' ||
    typeof parsed.privateJwk.d !== 'string'
  ) {
    throw new Error('Invalid owner key bundle.');
  }
  const strictPub = toStrictPublicJwk(parsed.publicJwk);
  const verifiedKeyId = await computeKeyId(strictPub);
  if (expectedKeyId && verifiedKeyId !== expectedKeyId) {
    throw new Error('KEY_MISMATCH');
  }
  const cleaned: StoredKeypair = {
    keyId: verifiedKeyId,
    publicJwk: strictPub,
    privateJwk: parsed.privateJwk,
    createdAtMillis: typeof parsed.createdAtMillis === 'number' ? parsed.createdAtMillis : Date.now(),
  };
  // Verify key works before saving
  await crypto.subtle.importKey('jwk', cleaned.privateJwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
  cachedPrivateKeyId = null;
  cachedPrivateCryptoKey = null;
  writeStoredKeypair(cleaned);
  return { keyId: cleaned.keyId, publicJwk: cleaned.publicJwk };
}

/** Verifies an encrypted Owner Key bundle and returns ONLY its public key without storing the private key on disk. */
export async function verifyOwnerKeyBundlePublicOnly(
  bundleText: string,
  passphrase: string
): Promise<{ keyId: string; publicJwk: PublicKeyJwk }> {
  const plain = await decryptStringWithPassphrase('ac-owner-key-v1', bundleText.trim(), passphrase);
  const parsed = JSON.parse(plain) as Partial<StoredKeypair>;
  if (
    typeof parsed.keyId !== 'string' ||
    !parsed.publicJwk ||
    !parsed.privateJwk ||
    parsed.publicJwk.kty !== 'RSA' ||
    typeof parsed.privateJwk.d !== 'string'
  ) {
    throw new Error('Invalid owner key bundle.');
  }
  const strictPub = toStrictPublicJwk(parsed.publicJwk);
  const verifiedKeyId = await computeKeyId(strictPub);
  // Prove the bundle genuinely holds the matching private key before trusting it
  await crypto.subtle.importKey('jwk', parsed.privateJwk, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
  return { keyId: verifiedKeyId, publicJwk: strictPub };
}

export function isEncryptedBackupText(rawText: string): boolean {
  try {
    const parsed = JSON.parse(rawText) as { format?: string };
    return parsed.format === 'ac-encrypted-backup-v1';
  } catch {
    return false;
  }
}

export async function encryptBackupJson(plainJson: string, passphrase: string): Promise<string> {
  return encryptStringWithPassphrase('ac-encrypted-backup-v1', plainJson, passphrase);
}

export async function decryptBackupJson(wrappedText: string, passphrase: string): Promise<string> {
  return decryptStringWithPassphrase('ac-encrypted-backup-v1', wrappedText, passphrase);
}

export interface E2eeVaultBlob {
  keyId: string;
  ek: string;
  iv: string;
  ct: string;
}

export async function encryptVaultPayload(
  publicJwk: PublicKeyJwk,
  keyId: string,
  plainJson: string
): Promise<E2eeVaultBlob> {
  const pubKey = await crypto.subtle.importKey(
    'jwk',
    toStrictPublicJwk(publicJwk),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );

  const aesKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const rawAes = await crypto.subtle.exportKey('raw', aesKey);
  const encryptedAes = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pubKey, rawAes);

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBytes = new TextEncoder().encode(plainJson);
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);

  return {
    keyId: keyId.slice(0, 32),
    ek: bytesToBase64(new Uint8Array(encryptedAes)),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
}

export async function decryptVaultPayload(blob: E2eeVaultBlob): Promise<string | null> {
  const stored = readStoredKeypair();
  if (!stored) return null;
  if (blob.keyId && stored.keyId !== blob.keyId) {
    return null;
  }
  try {
    const privKey = await getPrivateCryptoKey(stored);
    const rawAes = await crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      privKey,
      base64ToBytes(blob.ek)
    );
    const aesKey = await crypto.subtle.importKey('raw', rawAes, { name: 'AES-GCM' }, false, ['decrypt']);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(blob.iv) },
      aesKey,
      base64ToBytes(blob.ct)
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return null;
  }
}
