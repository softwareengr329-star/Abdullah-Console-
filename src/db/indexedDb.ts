import type {
  AppSettings,
  AuditLogEntry,
  BackupPayload,
  Customer,
  DailyClosingRecord,
  ExpenseEntry,
  GameSession,
  PaymentEntry,
  QueueItem,
  Station,
  UserAccount,
} from '../types';
import { generateSaltHex, hashPinWithSalt } from '../utils/security';

export const DB_NAME = 'abdullah_console_db';
export const DB_VERSION = 1;
export const BACKUP_SCHEMA_VERSION = 1;

export type StoreName =
  | 'settings'
  | 'stations'
  | 'users'
  | 'customers'
  | 'sessions'
  | 'payments'
  | 'queue'
  | 'expenses'
  | 'dailyClosings'
  | 'auditLogs';

const ALL_STORES: StoreName[] = [
  'settings',
  'stations',
  'users',
  'customers',
  'sessions',
  'payments',
  'queue',
  'expenses',
  'dailyClosings',
  'auditLogs',
];

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('stations')) {
        db.createObjectStore('stations', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('users')) {
        db.createObjectStore('users', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('customers')) {
        const s = db.createObjectStore('customers', { keyPath: 'id' });
        s.createIndex('normalizedName', 'normalizedName', { unique: false });
      }
      if (!db.objectStoreNames.contains('sessions')) {
        const s = db.createObjectStore('sessions', { keyPath: 'id' });
        s.createIndex('stationId', 'stationId', { unique: false });
        s.createIndex('startTimeMillis', 'startTimeMillis', { unique: false });
      }
      if (!db.objectStoreNames.contains('payments')) {
        const s = db.createObjectStore('payments', { keyPath: 'id' });
        s.createIndex('sessionId', 'sessionId', { unique: false });
        s.createIndex('idempotencyKey', 'idempotencyKey', { unique: true });
      }
      if (!db.objectStoreNames.contains('queue')) {
        db.createObjectStore('queue', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('expenses')) {
        const s = db.createObjectStore('expenses', { keyPath: 'id' });
        s.createIndex('dateKey', 'dateKey', { unique: false });
      }
      if (!db.objectStoreNames.contains('dailyClosings')) {
        db.createObjectStore('dailyClosings', { keyPath: 'dateKey' });
      }
      if (!db.objectStoreNames.contains('auditLogs')) {
        const s = db.createObjectStore('auditLogs', { keyPath: 'id' });
        s.createIndex('timestampMillis', 'timestampMillis', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function getAllFromStore<T>(storeName: StoreName): Promise<T[]> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readonly');
  const data = await reqToPromise<T[]>(tx.objectStore(storeName).getAll());
  await txDone(tx);
  return data;
}

export async function putItem<T>(storeName: StoreName, item: T): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).put(item);
  await txDone(tx);
}

export async function deleteItem(storeName: StoreName, key: IDBValidKey): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).delete(key);
  await txDone(tx);
}

export function createDefaultSettings(): AppSettings {
  return {
    id: 'app-settings',
    clubName: 'Abdullah Console',
    currencyPrefix: 'Rs.',
    currencyCode: 'PKR',
    pricing: {
      single30: 100,
      single60: 200,
      double30: 250,
      double60: 400,
    },
    autoLock: '2m',
    theme: 'dark',
    lastBackupAtMillis: null,
    notificationsEnabled: false,
    updatedAtMillis: Date.now(),
  };
}

export function createDefaultStations(): Station[] {
  return [
    { id: 'station-1', name: 'PS5 01', maintenance: false, activeSessionId: null },
    { id: 'station-2', name: 'PS5 02', maintenance: false, activeSessionId: null },
  ];
}

export interface HydratedData {
  settings: AppSettings;
  stations: Station[];
  users: UserAccount[];
  customers: Customer[];
  sessions: GameSession[];
  payments: PaymentEntry[];
  queue: QueueItem[];
  expenses: ExpenseEntry[];
  dailyClosings: DailyClosingRecord[];
  auditLogs: AuditLogEntry[];
}

export async function hydrateAndSeedDatabase(): Promise<HydratedData> {
  const [
    settingsList,
    stationsRaw,
    usersRaw,
    customers,
    sessions,
    payments,
    queue,
    expenses,
    dailyClosings,
    auditLogs,
  ] = await Promise.all([
    getAllFromStore<AppSettings>('settings'),
    getAllFromStore<Station>('stations'),
    getAllFromStore<UserAccount>('users'),
    getAllFromStore<Customer>('customers'),
    getAllFromStore<GameSession>('sessions'),
    getAllFromStore<PaymentEntry>('payments'),
    getAllFromStore<QueueItem>('queue'),
    getAllFromStore<ExpenseEntry>('expenses'),
    getAllFromStore<DailyClosingRecord>('dailyClosings'),
    getAllFromStore<AuditLogEntry>('auditLogs'),
  ]);

  let settings = settingsList.find((s) => s.id === 'app-settings');
  if (!settings) {
    settings = createDefaultSettings();
    await putItem('settings', settings);
  }

  let stations = stationsRaw;
  if (stations.length !== 2) {
    const defaults = createDefaultStations();
    stations = defaults.map((def) => stationsRaw.find((s) => s.id === def.id) ?? def);
    const db = await openDatabase();
    const tx = db.transaction('stations', 'readwrite');
    for (const st of stations) tx.objectStore('stations').put(st);
    await txDone(tx);
  }

  // Reconcile stale activeSessionId pointers against real running/paused sessions
  const activeByStation = new Map<string, string>();
  for (const sess of sessions) {
    if (sess.status === 'running' || sess.status === 'paused') {
      activeByStation.set(sess.stationId, sess.id);
    }
  }
  const fixedStations: Station[] = [];
  for (const st of stations) {
    const realActive = activeByStation.get(st.id) ?? null;
    if (st.activeSessionId !== realActive) {
      const updated = { ...st, activeSessionId: realActive };
      await putItem('stations', updated);
      fixedStations.push(updated);
    } else {
      fixedStations.push(st);
    }
  }
  stations = fixedStations.sort((a, b) => a.id.localeCompare(b.id));

  let users = usersRaw;
  if (users.length === 0) {
    const salt = generateSaltHex(16);
    const initialPin = ['0', '0', '0', '0'].join('');
    const hash = await hashPinWithSalt(initialPin, salt);
    const owner: UserAccount = {
      id: 'owner-1',
      name: 'Owner',
      role: 'owner',
      pinSalt: salt,
      pinHash: hash,
      createdAtMillis: Date.now(),
    };
    await putItem('users', owner);
    users = [owner];
  }

  return {
    settings,
    stations,
    users: users.sort((a, b) => a.createdAtMillis - b.createdAtMillis),
    customers: customers.sort((a, b) => b.updatedAtMillis - a.updatedAtMillis),
    sessions: sessions.sort((a, b) => b.startTimeMillis - a.startTimeMillis),
    payments: payments.sort((a, b) => b.createdAtMillis - a.createdAtMillis),
    queue: queue.sort((a, b) => a.addedAtMillis - b.addedAtMillis),
    expenses: expenses.sort((a, b) => b.createdAtMillis - a.createdAtMillis),
    dailyClosings,
    auditLogs: auditLogs.sort((a, b) => b.timestampMillis - a.timestampMillis),
  };
}

export async function runAtomicBatch(
  ops: Array<
    | { type: 'put'; store: StoreName; value: unknown }
    | { type: 'delete'; store: StoreName; key: IDBValidKey }
  >
): Promise<void> {
  if (ops.length === 0) return;
  const stores = Array.from(new Set(ops.map((o) => o.store)));
  const db = await openDatabase();
  const tx = db.transaction(stores, 'readwrite');
  for (const op of ops) {
    if (op.type === 'put') {
      tx.objectStore(op.store).put(op.value);
    } else {
      tx.objectStore(op.store).delete(op.key);
    }
  }
  await txDone(tx);
}

export function buildBackupPayload(data: HydratedData): BackupPayload {
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: 'Abdullah Console',
    exportedAtMillis: Date.now(),
    settings: data.settings,
    stations: data.stations,
    users: data.users,
    customers: data.customers,
    sessions: data.sessions,
    payments: data.payments,
    queue: data.queue,
    expenses: data.expenses,
    dailyClosings: data.dailyClosings,
    auditLogs: data.auditLogs,
  };
}

function dedupeById<T extends { id: string }>(arr: unknown): T[] {
  if (!Array.isArray(arr)) return [];
  const map = new Map<string, T>();
  for (const item of arr) {
    if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
      const typed = item as T;
      if (!map.has(typed.id)) {
        map.set(typed.id, typed);
      }
    }
  }
  return Array.from(map.values());
}

export interface RestoreValidationResult {
  valid: boolean;
  error?: string;
  data?: HydratedData;
  droppedOrphanPayments?: number;
  clearedStaleStations?: number;
}

export function validateBackupJson(rawText: string): RestoreValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { valid: false, error: 'Invalid JSON file format.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: 'Backup file structure is invalid.' };
  }
  const obj = parsed as Partial<BackupPayload>;
  if (obj.app !== 'Abdullah Console') {
    return { valid: false, error: 'This file is not an Abdullah Console backup.' };
  }
  if (typeof obj.schemaVersion !== 'number' || obj.schemaVersion < 1) {
    return { valid: false, error: 'Unsupported backup schema version.' };
  }

  const defaults = createDefaultSettings();
  const settingsRaw = obj.settings && typeof obj.settings === 'object' ? obj.settings : defaults;
  const settings: AppSettings = {
    ...defaults,
    ...settingsRaw,
    id: 'app-settings',
    pricing: {
      single30: Number(settingsRaw.pricing?.single30) > 0 ? Number(settingsRaw.pricing.single30) : defaults.pricing.single30,
      single60: Number(settingsRaw.pricing?.single60) > 0 ? Number(settingsRaw.pricing.single60) : defaults.pricing.single60,
      double30: Number(settingsRaw.pricing?.double30) > 0 ? Number(settingsRaw.pricing.double30) : defaults.pricing.double30,
      double60: Number(settingsRaw.pricing?.double60) > 0 ? Number(settingsRaw.pricing.double60) : defaults.pricing.double60,
    },
  };

  const users = dedupeById<UserAccount>(obj.users).filter(
    (u) => typeof u.pinHash === 'string' && typeof u.pinSalt === 'string' && typeof u.name === 'string'
  );
  if (users.length === 0) {
    return { valid: false, error: 'Backup contains no valid user accounts.' };
  }
  if (!users.some((u) => u.role === 'owner')) {
    return { valid: false, error: 'Backup must include at least one Owner account.' };
  }

  const customers = dedupeById<Customer>(obj.customers);
  const sessions = dedupeById<GameSession>(obj.sessions).filter(
    (s) =>
      (s.stationId === 'station-1' || s.stationId === 'station-2') &&
      typeof s.startTimeMillis === 'number' &&
      Number.isFinite(s.startTimeMillis)
  );
  const sessionIds = new Set(sessions.map((s) => s.id));

  const rawPayments = dedupeById<PaymentEntry>(obj.payments);
  const validPayments = rawPayments.filter((p) => sessionIds.has(p.sessionId));
  const droppedOrphanPayments = rawPayments.length - validPayments.length;

  const queue = dedupeById<QueueItem>(obj.queue);
  const expenses = dedupeById<ExpenseEntry>(obj.expenses);
  const auditLogs = dedupeById<AuditLogEntry>(obj.auditLogs);

  const closingMap = new Map<string, DailyClosingRecord>();
  if (Array.isArray(obj.dailyClosings)) {
    for (const c of obj.dailyClosings) {
      if (c && typeof c === 'object' && typeof c.dateKey === 'string' && !closingMap.has(c.dateKey)) {
        closingMap.set(c.dateKey, c);
      }
    }
  }
  const dailyClosings = Array.from(closingMap.values());

  const activeSessionByStation = new Map<string, string>();
  for (const sess of sessions) {
    if (sess.status === 'running' || sess.status === 'paused') {
      if (!activeSessionByStation.has(sess.stationId)) {
        activeSessionByStation.set(sess.stationId, sess.id);
      }
    }
  }

  const defaultStations = createDefaultStations();
  const rawStations = Array.isArray(obj.stations) ? obj.stations : [];
  let clearedStaleStations = 0;
  const stations: Station[] = defaultStations.map((def) => {
    const incoming = rawStations.find((s) => s && s.id === def.id);
    const realActive = activeSessionByStation.get(def.id) ?? null;
    if (incoming?.activeSessionId && incoming.activeSessionId !== realActive) {
      clearedStaleStations += 1;
    }
    return {
      id: def.id,
      name: incoming?.name?.trim() || def.name,
      maintenance: Boolean(incoming?.maintenance),
      activeSessionId: realActive,
    };
  });

  return {
    valid: true,
    droppedOrphanPayments,
    clearedStaleStations,
    data: {
      settings,
      stations,
      users,
      customers,
      sessions,
      payments: validPayments,
      queue,
      expenses,
      dailyClosings,
      auditLogs,
    },
  };
}

export async function restoreFullDatabase(data: HydratedData): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(ALL_STORES, 'readwrite');
  for (const store of ALL_STORES) {
    tx.objectStore(store).clear();
  }
  tx.objectStore('settings').put(data.settings);
  for (const s of data.stations) tx.objectStore('stations').put(s);
  for (const u of data.users) tx.objectStore('users').put(u);
  for (const c of data.customers) tx.objectStore('customers').put(c);
  for (const sess of data.sessions) tx.objectStore('sessions').put(sess);
  for (const p of data.payments) tx.objectStore('payments').put(p);
  for (const q of data.queue) tx.objectStore('queue').put(q);
  for (const e of data.expenses) tx.objectStore('expenses').put(e);
  for (const dc of data.dailyClosings) tx.objectStore('dailyClosings').put(dc);
  for (const a of data.auditLogs) tx.objectStore('auditLogs').put(a);
  await txDone(tx);
}
