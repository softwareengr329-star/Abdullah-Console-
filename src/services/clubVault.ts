import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { buildBackupPayload, validateBackupJson, type HydratedData } from '../db/indexedDb';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  decryptVaultPayload,
  encryptVaultPayload,
  getCachedOwnerPublicKey,
} from '../utils/e2ee';
import { fetchClubMasterKeyId } from './bookings';

const CLUB_VAULT_COLLECTION = 'clubVault';
const MANIFEST_ID = 'manifest';
const CHUNK_CHAR_SIZE = 600_000;
const MAX_CHUNKS = 20;

const DEVICE_ID_STORAGE_KEY = 'ac_vault_device_id_v1';
const LAST_VERSION_STORAGE_KEY = 'ac_vault_last_version_v1';
const LAST_SYNC_AT_STORAGE_KEY = 'ac_vault_last_sync_at_v1';

export interface ClubVaultManifestDoc {
  keyId: string;
  version: number;
  deviceId: string;
  ek: string;
  iv: string;
  chunkCount: number;
  totalBytes: number;
  updatedAtMillis: number;
  updatedAt?: unknown;
}

interface ClubVaultChunkDoc {
  index: number;
  keyId: string;
  version: number;
  data: string;
  updatedAt?: unknown;
}

export function getVaultDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8 && existing.length <= 64) return existing;
    const arr = crypto.getRandomValues(new Uint8Array(12));
    const hex = Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const next = `dev_${hex}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return `dev_${Date.now().toString(36)}_tmp`;
  }
}

export function getLocalVaultVersion(): number {
  try {
    const v = Number(localStorage.getItem(LAST_VERSION_STORAGE_KEY) || '0');
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
  } catch {
    return 0;
  }
}

export function setLocalVaultSyncMeta(version: number, syncedAtMillis: number): void {
  try {
    localStorage.setItem(LAST_VERSION_STORAGE_KEY, String(Math.floor(version)));
    localStorage.setItem(LAST_SYNC_AT_STORAGE_KEY, String(Math.floor(syncedAtMillis)));
  } catch {
    // Ignore storage errors
  }
}

export function getLocalVaultLastSyncMillis(): number | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_AT_STORAGE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export type PushVaultResult =
  | { status: 'ok'; version: number; syncedAtMillis: number }
  | { status: 'unauthorized' }
  | { status: 'too_large' };

export async function pushClubVaultSnapshot(
  clubData: HydratedData,
  options?: { expectedServerKeyId?: string | null }
): Promise<PushVaultResult> {
  const localPub = getCachedOwnerPublicKey();
  if (!localPub) return { status: 'unauthorized' };

  const serverKeyId =
    options?.expectedServerKeyId !== undefined
      ? options.expectedServerKeyId
      : await fetchClubMasterKeyId();

  if (!serverKeyId || serverKeyId !== localPub.keyId) {
    return { status: 'unauthorized' };
  }

  // Read current manifest version so version strictly increments
  let currentVersion = getLocalVaultVersion();
  try {
    const mSnap = await getDoc(doc(db, CLUB_VAULT_COLLECTION, MANIFEST_ID));
    if (mSnap.exists()) {
      const m = mSnap.data() as ClubVaultManifestDoc;
      if (typeof m.version === 'number' && m.version >= currentVersion) {
        currentVersion = m.version;
      }
    }
  } catch {
    // Proceed with local version fallback
  }

  const nextVersion = Math.max(1, currentVersion + 1);
  const plainJson = JSON.stringify(buildBackupPayload(clubData));
  const encrypted = await encryptVaultPayload(localPub.publicJwk, localPub.keyId, plainJson);

  const chunks: string[] = [];
  for (let i = 0; i < encrypted.ct.length; i += CHUNK_CHAR_SIZE) {
    chunks.push(encrypted.ct.slice(i, i + CHUNK_CHAR_SIZE));
  }
  if (chunks.length === 0 || chunks.length > MAX_CHUNKS) {
    return { status: 'too_large' };
  }

  const nowMillis = Date.now();
  const deviceId = getVaultDeviceId();
  const path = `${CLUB_VAULT_COLLECTION}/${MANIFEST_ID}`;

  try {
    const batch = writeBatch(db);
    chunks.forEach((dataPart, index) => {
      const chunkDoc: ClubVaultChunkDoc = {
        index,
        keyId: encrypted.keyId,
        version: nextVersion,
        data: dataPart,
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, CLUB_VAULT_COLLECTION, `chunk_${index}`), chunkDoc);
    });

    const manifestDoc: ClubVaultManifestDoc = {
      keyId: encrypted.keyId,
      version: nextVersion,
      deviceId,
      ek: encrypted.ek,
      iv: encrypted.iv,
      chunkCount: chunks.length,
      totalBytes: encrypted.ct.length,
      updatedAtMillis: nowMillis,
      updatedAt: serverTimestamp(),
    };
    batch.set(doc(db, CLUB_VAULT_COLLECTION, MANIFEST_ID), manifestDoc);

    await batch.commit();
    setLocalVaultSyncMeta(nextVersion, nowMillis);
    return { status: 'ok', version: nextVersion, syncedAtMillis: nowMillis };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export type PullVaultResult =
  | { status: 'empty' }
  | { status: 'unauthorized' }
  | { status: 'decrypt_failed' }
  | { status: 'invalid_data' }
  | { status: 'ok'; version: number; deviceId: string; updatedAtMillis: number; data: HydratedData };

export async function pullClubVaultSnapshot(): Promise<PullVaultResult> {
  const localPub = getCachedOwnerPublicKey();
  if (!localPub) return { status: 'unauthorized' };

  const mSnap = await getDoc(doc(db, CLUB_VAULT_COLLECTION, MANIFEST_ID));
  if (!mSnap.exists()) return { status: 'empty' };

  const manifest = mSnap.data() as ClubVaultManifestDoc;
  if (!manifest.keyId || manifest.keyId !== localPub.keyId) {
    return { status: 'unauthorized' };
  }

  const parts: string[] = [];
  for (let i = 0; i < manifest.chunkCount; i++) {
    const cSnap = await getDoc(doc(db, CLUB_VAULT_COLLECTION, `chunk_${i}`));
    if (!cSnap.exists()) return { status: 'invalid_data' };
    const chunk = cSnap.data() as ClubVaultChunkDoc;
    parts.push(chunk.data);
  }

  const fullCt = parts.join('');
  const plainJson = await decryptVaultPayload({
    keyId: manifest.keyId,
    ek: manifest.ek,
    iv: manifest.iv,
    ct: fullCt,
  });
  if (!plainJson) return { status: 'decrypt_failed' };

  const validation = validateBackupJson(plainJson);
  if (!validation.valid || !validation.data) return { status: 'invalid_data' };

  setLocalVaultSyncMeta(manifest.version, manifest.updatedAtMillis);
  return {
    status: 'ok',
    version: manifest.version,
    deviceId: manifest.deviceId,
    updatedAtMillis: manifest.updatedAtMillis,
    data: validation.data,
  };
}

export function subscribeClubVaultManifest(
  onUpdate: (manifest: ClubVaultManifestDoc | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, CLUB_VAULT_COLLECTION, MANIFEST_ID),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data() as ClubVaultManifestDoc);
    },
    (err) => {
      onError?.(err);
    }
  );
}
