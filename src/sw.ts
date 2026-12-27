import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import firebaseConfig from '../firebase-applet-config.json';

interface SwPreCacheEntry {
  revision: string | null;
  url: string;
}

interface SwWindowClient {
  id: string;
  url: string;
  focused: boolean;
  focus: () => Promise<SwWindowClient>;
  postMessage: (message: unknown) => void;
}

interface SwClients {
  matchAll: (options?: { type?: string; includeUncontrolled?: boolean }) => Promise<SwWindowClient[]>;
  openWindow: (url: string) => Promise<SwWindowClient | null>;
  claim: () => Promise<void>;
}

interface SwNotificationAction {
  action: string;
  title: string;
}

interface SwNotificationOptions extends NotificationOptions {
  vibrate?: number[];
  renotify?: boolean;
  actions?: SwNotificationAction[];
  showTrigger?: unknown;
}

interface SwRegistration extends ServiceWorkerRegistration {
  showNotification: (title: string, options?: SwNotificationOptions) => Promise<void>;
  getNotifications: (filter?: { tag?: string }) => Promise<Notification[]>;
}

interface SwExtendableEvent extends Event {
  waitUntil: (promise: Promise<unknown>) => void;
  tag?: string;
}

interface SwMessageEvent extends Event {
  data: unknown;
}

interface SwNotificationEvent extends Event {
  notification: Notification & { data?: { url?: string; page?: string } };
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwScope {
  __WB_MANIFEST: Array<SwPreCacheEntry | string>;
  registration: SwRegistration;
  clients: SwClients;
  location: Location;
  skipWaiting: () => Promise<void>;
  addEventListener: (type: string, listener: (event: never) => void) => void;
}

declare const self: SwScope;
const sw = self;

// Standard Workbox offline precaching & font runtime caching
void sw.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

// ---------- Background Notification & Timer Engine ----------

export interface SwScheduledTimer {
  id: string;
  sessionId: string;
  kind: '10m' | 'done';
  stationName: string;
  customerName: string;
  targetMinutes: number;
  fireAtMillis: number;
  fired?: boolean;
}

export interface SwAlertConfig {
  ownerAlertsActive: boolean;
  notificationsEnabled: boolean;
  sessionAlerts: boolean;
  bookingAlerts: boolean;
  authorizedKeyId: string | null;
}

const SW_DB_NAME = 'ac_sw_alerts_db';
const SW_STORE = 'kv';
const KEY_CONFIG = 'alert_config';
const KEY_TIMERS = 'scheduled_timers';
const KEY_SEEN_BOOKINGS = 'seen_booking_ids';

const DEFAULT_SW_CONFIG: SwAlertConfig = {
  ownerAlertsActive: false,
  notificationsEnabled: false,
  sessionAlerts: true,
  bookingAlerts: true,
  authorizedKeyId: null,
};

function openSwDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SW_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SW_STORE)) {
        db.createObjectStore(SW_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvGet<T>(key: string, fallback: T): Promise<T> {
  try {
    const db = await openSwDb();
    return await new Promise<T>((resolve) => {
      const tx = db.transaction(SW_STORE, 'readonly');
      const req = tx.objectStore(SW_STORE).get(key);
      req.onsuccess = () => resolve(req.result === undefined ? fallback : (req.result as T));
      req.onerror = () => resolve(fallback);
    });
  } catch {
    return fallback;
  }
}

async function kvSet(key: string, val: unknown): Promise<void> {
  try {
    const db = await openSwDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(SW_STORE, 'readwrite');
      tx.objectStore(SW_STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore storage errors
  }
}

const activeTimeouts = new Map<string, number>();

function clearActiveTimeouts(): void {
  for (const timerHandle of activeTimeouts.values()) {
    clearTimeout(timerHandle);
  }
  activeTimeouts.clear();
}

async function broadcastToClients(msg: unknown): Promise<void> {
  try {
    const list = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      c.postMessage(msg);
    }
  } catch {
    // Ignore
  }
}

async function showSwBellNotification(params: {
  title: string;
  body: string;
  tag: string;
  page: 'dashboard' | 'bookings';
  bellTone: 'session-done' | 'session-10m' | 'booking';
}): Promise<void> {
  try {
    await broadcastToClients({ type: 'PLAY_BELL', tone: params.bellTone });
    await sw.registration.showNotification(params.title, {
      body: params.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: params.tag,
      renotify: true,
      requireInteraction: true,
      vibrate:
        params.bellTone === 'session-done'
          ? [320, 120, 320, 120, 450]
          : [250, 100, 250, 100, 350],
      data: {
        url: `/?page=${params.page}`,
        page: params.page,
      },
      actions: [
        {
          action: 'open',
          title: params.page === 'bookings' ? 'View Booking' : 'Open Console',
        },
      ],
    });
  } catch {
    // Notification permission may not be granted
  }
}

async function fireTimerAlert(timer: SwScheduledTimer): Promise<void> {
  const cfg = await kvGet<SwAlertConfig>(KEY_CONFIG, DEFAULT_SW_CONFIG);
  if (!cfg.ownerAlertsActive || !cfg.notificationsEnabled || !cfg.sessionAlerts) return;

  if (timer.kind === 'done') {
    await showSwBellNotification({
      title: `Time Poora Ho Gaya — ${timer.stationName}`,
      body: `${timer.customerName} ka ${timer.targetMinutes} min session time mukammal ho gaya hai!`,
      tag: `sess-done-${timer.sessionId}`,
      page: 'dashboard',
      bellTone: 'session-done',
    });
  } else {
    await showSwBellNotification({
      title: `${timer.stationName} — 10 Min Baqi`,
      body: `${timer.customerName} ka time 10 min mein poora hone wala hai.`,
      tag: `sess-10m-${timer.sessionId}`,
      page: 'dashboard',
      bellTone: 'session-10m',
    });
  }
}

async function sweepOverdueTimers(): Promise<void> {
  const timers = await kvGet<SwScheduledTimer[]>(KEY_TIMERS, []);
  if (timers.length === 0) return;

  const now = Date.now();
  let changed = false;
  const remaining: SwScheduledTimer[] = [];

  for (const t of timers) {
    if (t.fired) continue;
    if (now >= t.fireAtMillis) {
      changed = true;
      await fireTimerAlert(t);
    } else {
      remaining.push(t);
    }
  }

  if (changed) {
    await kvSet(KEY_TIMERS, remaining);
  }
}

function scheduleLocalSwTimers(timers: SwScheduledTimer[], cfg: SwAlertConfig): void {
  clearActiveTimeouts();
  if (!cfg.ownerAlertsActive || !cfg.notificationsEnabled || !cfg.sessionAlerts) return;

  const now = Date.now();
  const TriggerCtor = (
    globalThis as unknown as { TimestampTrigger?: new (timestamp: number) => unknown }
  ).TimestampTrigger;

  for (const t of timers) {
    if (t.fired) continue;
    const delay = t.fireAtMillis - now;

    // 1) Experimental OS-level Notification Trigger (survives full app/SW kill where supported)
    if (TriggerCtor && delay > 1500) {
      try {
        const title =
          t.kind === 'done'
            ? `Time Poora Ho Gaya — ${t.stationName}`
            : `${t.stationName} — 10 Min Baqi`;
        const body =
          t.kind === 'done'
            ? `${t.customerName} ka ${t.targetMinutes} min session time mukammal ho gaya hai!`
            : `${t.customerName} ka time 10 min mein poora hone wala hai.`;
        void sw.registration.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: t.kind === 'done' ? `sess-done-${t.sessionId}` : `sess-10m-${t.sessionId}`,
          renotify: true,
          requireInteraction: true,
          vibrate: [300, 120, 300, 120, 450],
          showTrigger: new TriggerCtor(t.fireAtMillis),
          data: { url: '/?page=dashboard', page: 'dashboard' },
        });
      } catch {
        // Fallback below handles platforms without TimestampTrigger
      }
    }

    // 2) Active SW timer fallback (works while device is awake or app is minimized/backgrounded)
    if (delay <= 0) {
      void sweepOverdueTimers();
    } else if (delay <= 6 * 60 * 60 * 1000) {
      const handle = setTimeout(() => {
        activeTimeouts.delete(t.id);
        void sweepOverdueTimers();
      }, delay) as unknown as number;
      activeTimeouts.set(t.id, handle);
    }
  }
}

function getNext7DateKeys(): string[] {
  const keys: string[] = [];
  const base = new Date();
  base.setHours(12, 0, 0, 0);
  for (let i = 0; i < 7; i++) {
    const d = new Date(base.getTime() + i * 86_400_000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    keys.push(`${y}-${m}-${day}`);
  }
  return keys;
}

function formatSlotShort(startMin: number, endMin: number): string {
  const fmt = (mins: number) => {
    const norm = ((mins % 1440) + 1440) % 1440;
    const h24 = Math.floor(norm / 60);
    const m = norm % 60;
    const p = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${p}`;
  };
  return `${fmt(startMin)} - ${fmt(endMin)}`;
}

interface FirestoreFieldVal {
  stringValue?: string;
  integerValue?: string | number;
  mapValue?: { fields?: Record<string, FirestoreFieldVal> };
}

async function checkNewBookingsFromFirestore(): Promise<void> {
  const cfg = await kvGet<SwAlertConfig>(KEY_CONFIG, DEFAULT_SW_CONFIG);
  if (
    !cfg.ownerAlertsActive ||
    !cfg.notificationsEnabled ||
    !cfg.bookingAlerts ||
    !cfg.authorizedKeyId
  ) {
    return;
  }

  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  if (!projectId) return;

  const dateKeys = getNext7DateKeys();
  const endpoint = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents:runQuery`;

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'bookingsV2' }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: 'dateKey' },
                    op: 'IN',
                    value: {
                      arrayValue: {
                        values: dateKeys.map((k) => ({ stringValue: k })),
                      },
                    },
                  },
                },
                {
                  fieldFilter: {
                    field: { fieldPath: 'stationId' },
                    op: 'IN',
                    value: {
                      arrayValue: {
                        values: [{ stringValue: 'station-1' }, { stringValue: 'station-2' }],
                      },
                    },
                  },
                },
              ],
            },
          },
          limit: 60,
        },
      }),
    });

    if (!resp.ok) return;
    const rows = (await resp.json()) as Array<{
      document?: { fields?: Record<string, FirestoreFieldVal> };
    }>;

    const seen = await kvGet<string[]>(KEY_SEEN_BOOKINGS, []);
    const seenSet = new Set(seen);
    let added = false;

    for (const row of rows) {
      const fields = row.document?.fields;
      if (!fields) continue;
      const id = fields.id?.stringValue;
      const status = fields.status?.stringValue;
      const e2eeKeyId = fields.e2ee?.mapValue?.fields?.keyId?.stringValue;
      if (!id || status !== 'confirmed') continue;
      if (e2eeKeyId && e2eeKeyId !== cfg.authorizedKeyId) continue;

      if (!seenSet.has(id)) {
        seenSet.add(id);
        added = true;

        const stationName = fields.stationName?.stringValue || 'PS5';
        const dateKey = fields.dateKey?.stringValue || '';
        const startMin = Number(fields.startMinutes?.integerValue ?? 0);
        const endMin = Number(fields.endMinutes?.integerValue ?? startMin + 60);
        const range = formatSlotShort(startMin, endMin);

        await showSwBellNotification({
          title: `Nayi Online Booking! — ${stationName}`,
          body: `${range} (${dateKey}) slot book ho gaya hai. App open kar ke details dekhein.`,
          tag: `new-booking-${id}`,
          page: 'bookings',
          bellTone: 'booking',
        });
      }
    }

    if (added) {
      // Keep bounded list of latest 250 seen booking IDs
      const nextSeen = Array.from(seenSet).slice(-250);
      await kvSet(KEY_SEEN_BOOKINGS, nextSeen);
    }
  } catch {
    // Offline or transient network error — retry on next sync/wake
  }
}

sw.addEventListener('activate', (event: SwExtendableEvent) => {
  event.waitUntil(
    (async () => {
      const cfg = await kvGet<SwAlertConfig>(KEY_CONFIG, DEFAULT_SW_CONFIG);
      const timers = await kvGet<SwScheduledTimer[]>(KEY_TIMERS, []);
      await sweepOverdueTimers();
      scheduleLocalSwTimers(timers, cfg);
    })()
  );
});

sw.addEventListener('message', (event: SwMessageEvent) => {
  const payload = event.data as
    | { type: 'SKIP_WAITING' }
    | { type: 'SET_ALERT_CONFIG'; config: SwAlertConfig }
    | { type: 'SYNC_SESSION_TIMERS'; timers: SwScheduledTimer[] }
    | { type: 'MARK_BOOKINGS_SEEN'; ids: string[] }
    | { type: 'CHECK_ALERTS_NOW' }
    | undefined;

  if (!payload || typeof payload !== 'object') return;

  if (payload.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
    return;
  }

  if (payload.type === 'SET_ALERT_CONFIG') {
    void (async () => {
      await kvSet(KEY_CONFIG, payload.config);
      const timers = await kvGet<SwScheduledTimer[]>(KEY_TIMERS, []);
      scheduleLocalSwTimers(timers, payload.config);
    })();
    return;
  }

  if (payload.type === 'SYNC_SESSION_TIMERS') {
    void (async () => {
      const cfg = await kvGet<SwAlertConfig>(KEY_CONFIG, DEFAULT_SW_CONFIG);
      await kvSet(KEY_TIMERS, payload.timers);
      await sweepOverdueTimers();
      const freshTimers = await kvGet<SwScheduledTimer[]>(KEY_TIMERS, []);
      scheduleLocalSwTimers(freshTimers, cfg);
    })();
    return;
  }

  if (payload.type === 'MARK_BOOKINGS_SEEN') {
    void (async () => {
      const existing = await kvGet<string[]>(KEY_SEEN_BOOKINGS, []);
      const merged = Array.from(new Set([...existing, ...payload.ids])).slice(-250);
      await kvSet(KEY_SEEN_BOOKINGS, merged);
    })();
    return;
  }

  if (payload.type === 'CHECK_ALERTS_NOW') {
    void Promise.all([sweepOverdueTimers(), checkNewBookingsFromFirestore()]);
  }
});

sw.addEventListener('periodicsync', (event: SwExtendableEvent) => {
  if (!event.tag || event.tag === 'ac-check-alerts') {
    event.waitUntil(Promise.all([sweepOverdueTimers(), checkNewBookingsFromFirestore()]));
  }
});

sw.addEventListener('sync', (event: SwExtendableEvent) => {
  if (!event.tag || event.tag === 'ac-check-alerts') {
    event.waitUntil(Promise.all([sweepOverdueTimers(), checkNewBookingsFromFirestore()]));
  }
});

sw.addEventListener('notificationclick', (event: SwNotificationEvent) => {
  event.notification.close();
  const targetPage = event.notification.data?.page || 'dashboard';
  const targetUrl = event.notification.data?.url || `/?page=${targetPage}`;

  event.waitUntil(
    (async () => {
      const allClients = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of allClients) {
        if (client.url.startsWith(sw.location.origin)) {
          await client.focus();
          client.postMessage({ type: 'NAVIGATE_PAGE', page: targetPage });
          return;
        }
      }
      await sw.clients.openWindow(targetUrl);
    })()
  );
});
