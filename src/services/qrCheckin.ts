import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, testFirestoreConnection } from '../lib/firebase';
import type { AppSettings, PackageMinutes, PlayerType, Station } from '../types';

export type QrCheckinStatus = 'open' | 'submitted' | 'started' | 'cancelled';

export interface QrCheckinDoc {
  token: string;
  stationId: Station['id'];
  stationName: string;
  clubName: string;
  currencyPrefix: string;
  single30: number;
  single60: number;
  double30: number;
  double60: number;
  status: QrCheckinStatus;
  createdAt?: unknown;
  expiresAtMillis: number;
  customerName: string;
  customerPhone: string;
  playerType: PlayerType;
  packageMinutes: PackageMinutes;
  notes: string;
  submittedAt?: unknown;
}

const COLLECTION = 'qrCheckins';
const TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function generateQrToken(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `chk_${hex}`;
}

export async function createQrCheckinTicket(
  station: Station,
  settings: AppSettings
): Promise<QrCheckinDoc> {
  void testFirestoreConnection();
  const token = generateQrToken();
  const expiresAtMillis = Date.now() + TOKEN_TTL_MS;

  const payload = {
    token,
    stationId: station.id,
    stationName: station.name.slice(0, 60),
    clubName: (settings.clubName || 'Abdullah Console').slice(0, 80),
    currencyPrefix: (settings.currencyPrefix || 'Rs.').slice(0, 12),
    single30: Math.max(1, Math.min(100000, Math.round(settings.pricing.single30))),
    single60: Math.max(1, Math.min(100000, Math.round(settings.pricing.single60))),
    double30: Math.max(1, Math.min(100000, Math.round(settings.pricing.double30))),
    double60: Math.max(1, Math.min(100000, Math.round(settings.pricing.double60))),
    status: 'open' as const,
    createdAt: serverTimestamp(),
    expiresAtMillis,
    customerName: '',
    customerPhone: '',
    playerType: '1P' as const,
    packageMinutes: 30 as const,
    notes: '',
  };

  const path = `${COLLECTION}/${token}`;
  try {
    await setDoc(doc(db, COLLECTION, token), payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeQrCheckin(
  token: string,
  onUpdate: (data: QrCheckinDoc | null) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = `${COLLECTION}/${token}`;
  return onSnapshot(
    doc(db, COLLECTION, token),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data() as QrCheckinDoc);
    },
    (error) => {
      onError(error);
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Error already forwarded via onError callback
      }
    }
  );
}

export async function fetchQrCheckin(token: string): Promise<QrCheckinDoc | null> {
  if (!token || token.length < 16 || token.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(token)) {
    return null;
  }
  const path = `${COLLECTION}/${token}`;
  try {
    const snap = await getDoc(doc(db, COLLECTION, token));
    if (!snap.exists()) return null;
    return snap.data() as QrCheckinDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function submitCustomerCheckin(
  token: string,
  input: {
    customerName: string;
    customerPhone: string;
    playerType: PlayerType;
    packageMinutes: PackageMinutes;
    notes: string;
  }
): Promise<void> {
  const cleanName = input.customerName.trim().slice(0, 80);
  if (!cleanName) throw new Error('Customer name is required.');
  const cleanPhone = input.customerPhone.trim().slice(0, 24);
  const cleanNotes = input.notes.trim().slice(0, 200);

  const path = `${COLLECTION}/${token}`;
  try {
    await updateDoc(doc(db, COLLECTION, token), {
      customerName: cleanName,
      customerPhone: cleanPhone,
      playerType: input.playerType,
      packageMinutes: input.packageMinutes,
      notes: cleanNotes,
      status: 'submitted',
      submittedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markQrCheckinStatus(
  token: string,
  status: 'started' | 'cancelled'
): Promise<void> {
  const path = `${COLLECTION}/${token}`;
  try {
    await updateDoc(doc(db, COLLECTION, token), { status });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
