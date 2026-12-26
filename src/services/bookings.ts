import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, testFirestoreConnection } from '../lib/firebase';
import type { AppSettings, GameSession, PlayerType, PricingRates, Station, StationId } from '../types';
import {
  decryptCustomerDetails,
  encryptCustomerDetails,
  ensureOwnerKeypair,
  getCachedOwnerPublicKey,
  type E2eeEnvelope,
  type PublicKeyJwk,
} from '../utils/e2ee';

export type BookingDuration = 30 | 60 | 90 | 120;
export type BookingStatus = 'confirmed' | 'started' | 'cancelled';

export interface ClubLiveStatusDoc {
  clubName: string;
  currencyPrefix: string;
  station1Name: string;
  station2Name: string;
  station1Status: 'available' | 'running' | 'paused' | 'maintenance';
  station2Status: 'available' | 'running' | 'paused' | 'maintenance';
  station1ExpectedEndMillis: number;
  station2ExpectedEndMillis: number;
  single30: number;
  single60: number;
  double30: number;
  double60: number;
  openHour: number;
  closeHour: number;
  e2eeKeyId?: string;
  e2eePublicJwk?: PublicKeyJwk;
  e2eeIntegrated?: boolean;
  updatedAt?: unknown;
}

export interface BookingSlotDoc {
  slotKey: string;
  stationId: StationId;
  dateKey: string; // YYYY-MM-DD
  startMinutes: number; // 0..1410 step 30
  status: 'booked' | 'cancelled';
  updatedAt?: unknown;
}

export interface BookingRecordDoc {
  id: string;
  stationId: StationId;
  stationName: string;
  clubName: string;
  currencyPrefix: string;
  dateKey: string;
  startMinutes: number;
  durationMinutes: BookingDuration;
  endMinutes: number;
  playerType: PlayerType;
  estimatedPrice: number;
  customerName: string;
  customerPhone: string;
  notes: string;
  slotKeys: string[];
  status: BookingStatus;
  e2ee?: E2eeEnvelope;
  isEncrypted?: boolean;
  lockedForThisDevice?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

const CLUB_META_COLLECTION = 'clubMeta';
const LIVE_STATUS_ID = 'liveStatus';
const SLOTS_COLLECTION = 'bookingSlots';
const BOOKINGS_COLLECTION = 'bookings';

export const DEFAULT_OPEN_HOUR = 10; // 10:00 AM
export const DEFAULT_CLOSE_HOUR = 24; // 12:00 AM (Midnight)

export function formatLocalDateKeyFromDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getBookingDates(days = 7): Array<{
  dateKey: string;
  labelEn: string;
  labelRoman: string;
  shortSub: string;
}> {
  const out = [];
  const base = new Date();
  base.setHours(12, 0, 0, 0);

  for (let i = 0; i < days; i++) {
    const d = new Date(base.getTime() + i * 86_400_000);
    const dateKey = formatLocalDateKeyFromDate(d);
    const dayStr = d.toLocaleDateString('en-PK', { weekday: 'short' });
    const monthDay = d.toLocaleDateString('en-PK', { day: 'numeric', month: 'short' });
    if (i === 0) {
      out.push({ dateKey, labelEn: 'Today', labelRoman: 'Aaj', shortSub: monthDay });
    } else if (i === 1) {
      out.push({ dateKey, labelEn: 'Tomorrow', labelRoman: 'Kal', shortSub: monthDay });
    } else {
      out.push({ dateKey, labelEn: dayStr, labelRoman: dayStr, shortSub: monthDay });
    }
  }
  return out;
}

export function formatMinutesTo12h(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

export function formatSlotRange(startMinutes: number, endMinutes: number): string {
  const endLabel = endMinutes >= 1440 ? '12:00 AM' : formatMinutesTo12h(endMinutes);
  return `${formatMinutesTo12h(startMinutes)} – ${endLabel}`;
}

export function formatReadableDate(dateKey: string, lang: 'roman' | 'en' = 'roman'): string {
  const todayKey = formatLocalDateKeyFromDate(new Date());
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowKey = formatLocalDateKeyFromDate(tomorrow);

  const [y, m, d] = dateKey.split('-').map(Number);
  const dateObj = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
  const pretty = dateObj.toLocaleDateString('en-PK', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  if (dateKey === todayKey) return lang === 'roman' ? `Aaj (${pretty})` : `Today (${pretty})`;
  if (dateKey === tomorrowKey) return lang === 'roman' ? `Kal (${pretty})` : `Tomorrow (${pretty})`;
  return pretty;
}

export function buildSlotKey(stationId: StationId, dateKey: string, startMinutes: number): string {
  const stCode = stationId === 'station-1' ? 's1' : 's2';
  const compactDate = dateKey.replace(/-/g, '');
  const hh = String(Math.floor(startMinutes / 60)).padStart(2, '0');
  const mm = String(startMinutes % 60).padStart(2, '0');
  return `${stCode}_${compactDate}_${hh}${mm}`;
}

export function buildSlotKeysRange(
  stationId: StationId,
  dateKey: string,
  startMinutes: number,
  durationMinutes: BookingDuration
): string[] {
  const blocks = durationMinutes / 30;
  const keys: string[] = [];
  for (let i = 0; i < blocks; i++) {
    keys.push(buildSlotKey(stationId, dateKey, startMinutes + i * 30));
  }
  return keys;
}

export function estimateBookingPrice(
  rates: Pick<PricingRates, 'single30' | 'single60' | 'double30' | 'double60'>,
  playerType: PlayerType,
  durationMinutes: BookingDuration
): number {
  const r30 = playerType === '1P' ? rates.single30 : rates.double30;
  const r60 = playerType === '1P' ? rates.single60 : rates.double60;
  if (durationMinutes === 30) return Math.round(r30);
  if (durationMinutes === 60) return Math.round(r60);
  if (durationMinutes === 90) return Math.round(r60 + r30);
  return Math.round(r60 * 2);
}

export function mergeBookedRanges(slotMinutesList: number[]): Array<{ start: number; end: number }> {
  const sorted = Array.from(new Set(slotMinutesList)).sort((a, b) => a - b);
  const ranges: Array<{ start: number; end: number }> = [];
  for (const m of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last.end === m) {
      last.end = m + 30;
    } else {
      ranges.push({ start: m, end: m + 30 });
    }
  }
  return ranges;
}

export function generateBookingId(): string {
  const bytes = new Uint8Array(12);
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
  return `bk_${hex}`;
}

export function getStationLivePayload(
  settings: AppSettings,
  stations: Station[],
  sessions: GameSession[]
): Omit<ClubLiveStatusDoc, 'updatedAt'> {
  const s1 = stations.find((s) => s.id === 'station-1');
  const s2 = stations.find((s) => s.id === 'station-2');

  const resolveStation = (st: Station | undefined) => {
    if (!st) return { name: 'PS5', status: 'available' as const, expectedEndMillis: 0 };
    const active = st.activeSessionId
      ? sessions.find((x) => x.id === st.activeSessionId) ?? null
      : null;
    if (active && (active.status === 'running' || active.status === 'paused')) {
      const targetMs = active.targetMinutes * 60_000;
      const expectedEndMillis =
        active.status === 'running'
          ? Math.max(0, Math.round(active.startTimeMillis + active.totalPausedMillis + targetMs))
          : 0;
      return {
        name: st.name.slice(0, 60),
        status: active.status,
        expectedEndMillis,
      };
    }
    return {
      name: st.name.slice(0, 60),
      status: st.maintenance ? ('maintenance' as const) : ('available' as const),
      expectedEndMillis: 0,
    };
  };

  const r1 = resolveStation(s1);
  const r2 = resolveStation(s2);

  return {
    clubName: (settings.clubName || 'Abdullah Console').slice(0, 80),
    currencyPrefix: (settings.currencyPrefix || 'Rs.').slice(0, 12),
    station1Name: r1.name,
    station2Name: r2.name,
    station1Status: r1.status,
    station2Status: r2.status,
    station1ExpectedEndMillis: r1.expectedEndMillis,
    station2ExpectedEndMillis: r2.expectedEndMillis,
    single30: Math.max(1, Math.min(100000, Math.round(settings.pricing.single30))),
    single60: Math.max(1, Math.min(100000, Math.round(settings.pricing.single60))),
    double30: Math.max(1, Math.min(100000, Math.round(settings.pricing.double30))),
    double60: Math.max(1, Math.min(100000, Math.round(settings.pricing.double60))),
    openHour: DEFAULT_OPEN_HOUR,
    closeHour: DEFAULT_CLOSE_HOUR,
  };
}

export interface SyncLiveStatusOptions {
  /** Only set true when the Owner explicitly clicks "Set This Device as Main Owner Key" in Settings. */
  forcePublishKey?: boolean;
}

export interface ClubVaultStatus {
  loading: boolean;
  serverKeyId: string | null;
  localKeyId: string | null;
  authorized: boolean;
  integrated: boolean;
}

export async function syncClubLiveStatus(
  settings: AppSettings,
  stations: Station[],
  sessions: GameSession[],
  options?: SyncLiveStatusOptions
): Promise<void> {
  void testFirestoreConnection();
  const payload = getStationLivePayload(settings, stations, sessions);
  const path = `${CLUB_META_COLLECTION}/${LIVE_STATUS_ID}`;
  const forcePublish = options?.forcePublishKey === true;

  let keyToWrite: { keyId: string; publicJwk: PublicKeyJwk } | null = null;
  let preserveIntegrated = false;

  try {
    // Always read existing server doc first so a locked permanent integration or Master Key is never overwritten
    const existingSnap = await getDoc(doc(db, CLUB_META_COLLECTION, LIVE_STATUS_ID));
    const existing = existingSnap.exists() ? (existingSnap.data() as ClubLiveStatusDoc) : null;
    const isLockedIntegrated = existing?.e2eeIntegrated === true;

    if (isLockedIntegrated && existing?.e2eeKeyId && existing?.e2eePublicJwk) {
      preserveIntegrated = true;
      keyToWrite = { keyId: existing.e2eeKeyId, publicJwk: existing.e2eePublicJwk };
      if (forcePublish) {
        const localPub = getCachedOwnerPublicKey();
        if (!localPub || localPub.keyId !== existing.e2eeKeyId) {
          throw new Error('PORTAL_LOCKED');
        }
      }
    } else if (forcePublish) {
      const kp = await ensureOwnerKeypair();
      keyToWrite = { keyId: kp.keyId, publicJwk: kp.publicJwk };
    } else {
      const localPub = getCachedOwnerPublicKey();

      if (existing?.e2eeKeyId && existing?.e2eePublicJwk) {
        // Preserve the locked Master Key already on the server (even if this device does not hold it)
        keyToWrite = { keyId: existing.e2eeKeyId, publicJwk: existing.e2eePublicJwk };
      } else if (localPub) {
        keyToWrite = localPub;
      } else {
        // Only generate the very first key when the club has NO key locked yet
        try {
          const kp = await ensureOwnerKeypair();
          keyToWrite = { keyId: kp.keyId, publicJwk: kp.publicJwk };
        } catch {
          // Ignore if crypto API unavailable
        }
      }
    }

    await setDoc(doc(db, CLUB_META_COLLECTION, LIVE_STATUS_ID), {
      ...payload,
      ...(keyToWrite ? { e2eeKeyId: keyToWrite.keyId, e2eePublicJwk: keyToWrite.publicJwk } : {}),
      ...(preserveIntegrated ? { e2eeIntegrated: true } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'PORTAL_LOCKED') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/** Permanently integrates the public booking portal with the verified Owner public key (one-time only). */
export async function integrateBookingPortalWithKey(
  publicJwk: PublicKeyJwk,
  keyId: string
): Promise<void> {
  const path = `${CLUB_META_COLLECTION}/${LIVE_STATUS_ID}`;
  const docRef = doc(db, CLUB_META_COLLECTION, LIVE_STATUS_ID);

  try {
    const existingSnap = await getDoc(docRef);
    const existing = existingSnap.exists() ? (existingSnap.data() as ClubLiveStatusDoc) : null;

    if (existing?.e2eeIntegrated === true) {
      throw new Error('ALREADY_INTEGRATED');
    }

    const basePayload: Omit<ClubLiveStatusDoc, 'updatedAt' | 'e2eeKeyId' | 'e2eePublicJwk' | 'e2eeIntegrated'> =
      existing
        ? {
            clubName: (existing.clubName || 'Abdullah Console').slice(0, 80),
            currencyPrefix: (existing.currencyPrefix || 'Rs.').slice(0, 12),
            station1Name: (existing.station1Name || 'PS5 01').slice(0, 60),
            station2Name: (existing.station2Name || 'PS5 02').slice(0, 60),
            station1Status: existing.station1Status || 'available',
            station2Status: existing.station2Status || 'available',
            station1ExpectedEndMillis: existing.station1ExpectedEndMillis ?? 0,
            station2ExpectedEndMillis: existing.station2ExpectedEndMillis ?? 0,
            single30: Math.max(1, Math.min(100000, Math.round(existing.single30 || 100))),
            single60: Math.max(1, Math.min(100000, Math.round(existing.single60 || 200))),
            double30: Math.max(1, Math.min(100000, Math.round(existing.double30 || 250))),
            double60: Math.max(1, Math.min(100000, Math.round(existing.double60 || 400))),
            openHour: existing.openHour ?? DEFAULT_OPEN_HOUR,
            closeHour: existing.closeHour ?? DEFAULT_CLOSE_HOUR,
          }
        : {
            clubName: 'Abdullah Console',
            currencyPrefix: 'Rs.',
            station1Name: 'PS5 01',
            station2Name: 'PS5 02',
            station1Status: 'available',
            station2Status: 'available',
            station1ExpectedEndMillis: 0,
            station2ExpectedEndMillis: 0,
            single30: 100,
            single60: 200,
            double30: 250,
            double60: 400,
            openHour: DEFAULT_OPEN_HOUR,
            closeHour: DEFAULT_CLOSE_HOUR,
          };

    await setDoc(docRef, {
      ...basePayload,
      e2eeKeyId: keyId,
      e2eePublicJwk: publicJwk,
      e2eeIntegrated: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'ALREADY_INTEGRATED') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeClubVaultStatus(
  onUpdate: (status: ClubVaultStatus) => void
): Unsubscribe {
  let latestServerKeyId: string | null = null;
  let latestIntegrated = false;
  let loaded = false;

  const emit = () => {
    const localKeyId = getCachedOwnerPublicKey()?.keyId ?? null;
    const authorized = Boolean(latestServerKeyId && localKeyId && latestServerKeyId === localKeyId);
    onUpdate({
      loading: !loaded,
      serverKeyId: latestServerKeyId,
      localKeyId,
      authorized,
      integrated: latestIntegrated,
    });
  };

  const unsubMeta = subscribeClubLiveStatus(
    (meta) => {
      latestServerKeyId = meta?.e2eeKeyId ?? null;
      latestIntegrated = meta?.e2eeIntegrated === true;
      loaded = true;
      emit();
    },
    () => {
      loaded = true;
      emit();
    }
  );

  const onKeyChanged = () => emit();
  if (typeof window !== 'undefined') {
    window.addEventListener('ac-e2ee-key-changed', onKeyChanged);
  }

  return () => {
    unsubMeta();
    if (typeof window !== 'undefined') {
      window.removeEventListener('ac-e2ee-key-changed', onKeyChanged);
    }
  };
}

export async function fetchClubMasterKeyId(): Promise<string | null> {
  try {
    const snap = await getDoc(doc(db, CLUB_META_COLLECTION, LIVE_STATUS_ID));
    if (!snap.exists()) return null;
    const data = snap.data() as ClubLiveStatusDoc;
    return data.e2eeKeyId ?? null;
  } catch {
    return null;
  }
}

export function subscribeClubLiveStatus(
  onUpdate: (data: ClubLiveStatusDoc | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `${CLUB_META_COLLECTION}/${LIVE_STATUS_ID}`;
  return onSnapshot(
    doc(db, CLUB_META_COLLECTION, LIVE_STATUS_ID),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data() as ClubLiveStatusDoc);
    },
    (err) => {
      onError?.(err);
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch {
        // Forwarded to callback
      }
    }
  );
}

export function subscribeBookingSlotsForDate(
  dateKey: string,
  onUpdate: (slots: BookingSlotDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, SLOTS_COLLECTION),
    where('dateKey', '==', dateKey),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as BookingSlotDoc);
      onUpdate(list);
    },
    (err) => {
      onError?.(err);
      try {
        handleFirestoreError(err, OperationType.LIST, SLOTS_COLLECTION);
      } catch {
        // Forwarded to callback
      }
    }
  );
}

export async function createAtomicBooking(input: {
  stationId: StationId;
  stationName: string;
  clubName: string;
  currencyPrefix: string;
  dateKey: string;
  startMinutes: number;
  durationMinutes: BookingDuration;
  playerType: PlayerType;
  estimatedPrice: number;
  customerName: string;
  customerPhone: string;
  notes: string;
  e2eeKeyId?: string;
  e2eePublicJwk?: PublicKeyJwk;
}): Promise<BookingRecordDoc> {
  const cleanName = input.customerName.trim().slice(0, 80);
  const cleanPhone = input.customerPhone.trim().slice(0, 24);
  const cleanNotes = input.notes.trim().slice(0, 200);
  if (!cleanName) throw new Error('NAME_REQUIRED');
  if (cleanPhone.replace(/\D/g, '').length < 7) throw new Error('PHONE_REQUIRED');

  const endMinutes = input.startMinutes + input.durationMinutes;
  if (endMinutes > 1440) throw new Error('INVALID_RANGE');

  const slotKeys = buildSlotKeysRange(
    input.stationId,
    input.dateKey,
    input.startMinutes,
    input.durationMinutes
  );
  const bookingId = generateBookingId();

  // Encrypt customer name, phone, and notes end-to-end (mandatory by Firestore rules)
  if (!input.e2eePublicJwk || !input.e2eeKeyId) {
    throw new Error('E2EE_REQUIRED');
  }
  const e2eeEnvelope = await encryptCustomerDetails(input.e2eePublicJwk, input.e2eeKeyId, {
    customerName: cleanName,
    customerPhone: cleanPhone,
    notes: cleanNotes,
  });

  const storedPayload = {
    id: bookingId,
    stationId: input.stationId,
    stationName: input.stationName.slice(0, 60),
    clubName: input.clubName.slice(0, 80),
    currencyPrefix: input.currencyPrefix.slice(0, 12),
    dateKey: input.dateKey,
    startMinutes: input.startMinutes,
    durationMinutes: input.durationMinutes,
    endMinutes,
    playerType: input.playerType,
    estimatedPrice: Math.max(1, Math.min(100000, Math.round(input.estimatedPrice))),
    customerName: 'Encrypted Booking',
    customerPhone: 'ENCRYPTED',
    notes: '',
    slotKeys,
    status: 'confirmed' as const,
    e2ee: e2eeEnvelope,
  };

  try {
    await runTransaction(db, async (tx) => {
      const slotRefs = slotKeys.map((k) => doc(db, SLOTS_COLLECTION, k));
      const existingSnaps = await Promise.all(slotRefs.map((r) => tx.get(r)));

      for (const snap of existingSnaps) {
        if (snap.exists()) {
          const d = snap.data() as BookingSlotDoc;
          if (d.status === 'booked') {
            throw new Error('SLOT_TAKEN');
          }
        }
      }

      // Atomically lock every 30-minute block
      slotKeys.forEach((slotKey, idx) => {
        const blockStart = input.startMinutes + idx * 30;
        const ref = slotRefs[idx];
        const snap = existingSnaps[idx];
        if (snap.exists()) {
          tx.update(ref, {
            status: 'booked',
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(ref, {
            slotKey,
            stationId: input.stationId,
            dateKey: input.dateKey,
            startMinutes: blockStart,
            status: 'booked',
            updatedAt: serverTimestamp(),
          });
        }
      });

      // Create booking record (PII stays ciphertext in Firestore when e2ee envelope is attached)
      tx.set(doc(db, BOOKINGS_COLLECTION, bookingId), {
        ...storedPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    // Return plaintext copy locally for the customer's immediate confirmation card
    return {
      ...storedPayload,
      customerName: cleanName,
      customerPhone: cleanPhone,
      notes: cleanNotes,
      isEncrypted: Boolean(e2eeEnvelope),
    };
  } catch (error) {
    if (error instanceof Error && error.message === 'SLOT_TAKEN') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `${BOOKINGS_COLLECTION}/${bookingId}`);
  }
}

export async function decryptBookingRecord(raw: BookingRecordDoc): Promise<BookingRecordDoc> {
  if (!raw.e2ee) return raw;
  const decrypted = await decryptCustomerDetails(raw.e2ee);
  if (!decrypted) {
    return {
      ...raw,
      isEncrypted: true,
      lockedForThisDevice: true,
      customerName: 'Locked (Owner Key Needed)',
      customerPhone: 'Encrypted',
      notes: 'Import Owner Encryption Key in Settings to view.',
    };
  }
  return {
    ...raw,
    isEncrypted: true,
    lockedForThisDevice: false,
    customerName: decrypted.customerName || raw.customerName,
    customerPhone: decrypted.customerPhone || raw.customerPhone,
    notes: decrypted.notes,
  };
}

export async function fetchBookingById(bookingId: string): Promise<BookingRecordDoc | null> {
  if (!bookingId || bookingId.length < 16 || bookingId.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(bookingId)) {
    return null;
  }
  const path = `${BOOKINGS_COLLECTION}/${bookingId}`;
  try {
    const snap = await getDoc(doc(db, BOOKINGS_COLLECTION, bookingId));
    if (!snap.exists()) return null;
    const raw = snap.data() as BookingRecordDoc;
    return await decryptBookingRecord(raw);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeUpcomingBookings(
  _fromDateKey: string,
  onUpdate: (bookings: BookingRecordDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  let activeBookingsUnsub: Unsubscribe | null = null;
  let disposed = false;

  const stopBookingsListener = () => {
    if (activeBookingsUnsub) {
      activeBookingsUnsub();
      activeBookingsUnsub = null;
    }
  };

  const unsubVault = subscribeClubVaultStatus((status) => {
    if (disposed || status.loading) return;

    // Strictly refuse to query or expose ANY bookings on unauthorized / unpaired devices
    if (!status.authorized) {
      stopBookingsListener();
      onUpdate([]);
      return;
    }

    if (activeBookingsUnsub) return;

    const dateKeys = getBookingDates(7).map((d) => d.dateKey);
    const q = query(
      collection(db, BOOKINGS_COLLECTION),
      where('dateKey', 'in', dateKeys),
      where('stationId', 'in', ['station-1', 'station-2']),
      limit(150)
    );

    activeBookingsUnsub = onSnapshot(
      q,
      (snap) => {
        const rawList = snap.docs
          .map((d) => d.data() as BookingRecordDoc)
          .sort((a, b) => {
            if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
            return a.startMinutes - b.startMinutes;
          });
        void Promise.all(rawList.map((r) => decryptBookingRecord(r))).then((decryptedList) => {
          if (disposed) return;
          // Never show rows encrypted with someone else's key
          const readableOnly = decryptedList.filter((b) => !b.lockedForThisDevice);
          onUpdate(readableOnly);
        });
      },
      (err) => {
        onError?.(err);
        try {
          handleFirestoreError(err, OperationType.LIST, BOOKINGS_COLLECTION);
        } catch {
          // Forwarded to callback
        }
      }
    );
  });

  return () => {
    disposed = true;
    stopBookingsListener();
    unsubVault();
  };
}

export async function updateBookingStatusAtomic(
  booking: BookingRecordDoc,
  nextStatus: 'started' | 'cancelled'
): Promise<void> {
  const path = `${BOOKINGS_COLLECTION}/${booking.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, BOOKINGS_COLLECTION, booking.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });

    if (nextStatus === 'cancelled') {
      for (const slotKey of booking.slotKeys) {
        batch.update(doc(db, SLOTS_COLLECTION, slotKey), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
