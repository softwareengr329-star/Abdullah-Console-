import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildBackupPayload,
  deleteItem,
  hydrateAndSeedDatabase,
  putItem,
  restoreFullDatabase,
  runAtomicBatch,
  validateBackupJson,
  type HydratedData,
  type RestoreValidationResult,
} from '../db/indexedDb';
import type {
  AppPage,
  AppSettings,
  AuditLogEntry,
  AutoLockOption,
  Customer,
  DailyClosingRecord,
  ExpenseCategory,
  ExpenseEntry,
  GameSession,
  PackageMinutes,
  PaymentEntry,
  PaymentMethod,
  PlayerType,
  PricingRates,
  QueueItem,
  Station,
  StationId,
  ThemeMode,
  UserAccount,
  UserRole,
} from '../types';
import {
  deriveSessionMetrics,
  formatCurrency,
  getPackagePrice,
  getSessionPayable,
  getSessionRemaining,
} from '../utils/billing';
import { generateId } from '../utils/id';
import {
  loadReminderPrefs,
  markSwBookingsSeen,
  playBellRing,
  registerPeriodicBackgroundSync,
  sendLocalNotification,
  syncSwAlertConfig,
  syncSwSessionTimers,
  triggerSwAlertSweepNow,
  unlockNotificationAudio,
  type ReminderPreferences,
} from '../utils/notifications';
import { generateSaltHex, hashPinWithSalt, verifyPin } from '../utils/security';
import {
  formatLocalDateKeyFromDate,
  formatSlotRange,
  getStationLivePayload,
  subscribeClubVaultStatus,
  subscribeUpcomingBookings,
  syncClubLiveStatus,
  type BookingRecordDoc,
} from '../services/bookings';
import {
  getLocalVaultLastSyncMillis,
  getLocalVaultVersion,
  getVaultDeviceId,
  pullClubVaultSnapshot,
  pushClubVaultSnapshot,
  subscribeClubVaultManifest,
} from '../services/clubVault';

const AUTO_LOCK_MS: Record<AutoLockOption, number | null> = {
  off: null,
  immediate: 0,
  '1m': 60_000,
  '2m': 120_000,
  '5m': 300_000,
};

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'success' | 'error' | 'info';
}

export interface StartSessionInput {
  stationId: StationId;
  customerName: string;
  customerPhone: string;
  playerType: PlayerType;
  packageMinutes: PackageMinutes;
  notes: string;
  fromQueueId?: string;
}

export interface EndSessionInput {
  sessionId: string;
  discount: number;
  extraCharge: number;
  adjustmentReason: string;
}

export interface RecordPaymentInput {
  sessionId: string;
  amount: number;
  method: PaymentMethod;
  note: string;
  idempotencyKey: string;
}

export interface CorrectPaymentInput {
  paymentId: string;
  newAmount: number;
  newMethod: PaymentMethod;
  reason: string;
}

export interface AppContextValue {
  ready: boolean;
  nowMillis: number;
  data: HydratedData;
  currentUser: UserAccount | null;
  isLocked: boolean;
  activePage: AppPage;
  setActivePage: (page: AppPage) => void;
  recoveredSessionsCount: number;
  dismissRecoveryBanner: () => void;
  backupReminderDismissed: boolean;
  dismissBackupReminder: () => void;
  toasts: ToastMessage[];
  showToast: (text: string, tone?: 'success' | 'error' | 'info') => void;
  dismissToast: (id: string) => void;

  // Auth
  unlockWithUser: (user: UserAccount) => void;
  lockApp: () => void;

  // Station & Sessions
  toggleMaintenance: (stationId: StationId) => Promise<void>;
  startSession: (input: StartSessionInput) => Promise<GameSession | null>;
  pauseSession: (sessionId: string) => Promise<void>;
  resumeSession: (sessionId: string) => Promise<void>;
  addExtraTime: (sessionId: string, minutes: number) => Promise<void>;
  endSession: (input: EndSessionInput) => Promise<GameSession | null>;

  // Payments
  recordPayment: (input: RecordPaymentInput) => Promise<GameSession | null>;
  correctPayment: (input: CorrectPaymentInput) => Promise<boolean>;
  deletePayment: (paymentId: string) => Promise<boolean>;
  deleteSessionRecord: (sessionId: string) => Promise<boolean>;

  // Queue
  addQueueItem: (item: Omit<QueueItem, 'id' | 'addedAtMillis'>) => Promise<void>;
  removeQueueItem: (queueId: string) => Promise<void>;

  // Customers
  updateCustomer: (id: string, updates: { name: string; phone: string; notes: string }) => Promise<void>;
  deleteCustomer: (id: string) => Promise<void>;

  // Expenses
  addExpense: (input: {
    dateKey: string;
    category: ExpenseCategory;
    description: string;
    amount: number;
    method: PaymentMethod;
  }) => Promise<void>;
  deleteExpense: (id: string) => Promise<void>;

  // Daily Closing
  saveDailyClosing: (dateKey: string, actualCashCounted: number | null, notes: string) => Promise<void>;

  // Settings & Accounts
  updateStationName: (stationId: StationId, name: string) => Promise<void>;
  updatePricing: (pricing: PricingRates) => Promise<void>;
  updateClubSettings: (partial: Partial<Pick<AppSettings, 'clubName' | 'currencyPrefix' | 'currencyCode' | 'autoLock' | 'theme' | 'notificationsEnabled' | 'lastBackupAtMillis'>>) => Promise<void>;
  changeUserPin: (userId: string, newPin: string) => Promise<void>;
  addStaffAccount: (name: string, role: UserRole, pin: string) => Promise<UserAccount | null>;
  removeUserAccount: (userId: string) => Promise<boolean>;

  // Backup & Restore
  exportBackupJson: () => Promise<void>;
  inspectBackupJson: (rawText: string) => RestoreValidationResult;
  applyBackupRestore: (restored: HydratedData) => Promise<void>;
  resetAllSystemData: (ownerPin: string) => Promise<boolean>;

  // Encrypted Cloud Vault Sync (paired Owner devices only)
  syncClubVaultNow: (options?: { expectedServerKeyId?: string | null; quiet?: boolean }) => Promise<boolean>;
  cloudVaultSyncing: boolean;
  cloudVaultLastSyncMillis: number | null;
  cloudVaultAuthorized: boolean;

  // Convenience derived stats & live bookings
  upcomingBookings: BookingRecordDoc[];
  pendingCount: number;
  pendingTotalPkr: number;
  paidCount: number;
}

const AppContext = createContext<AppContextValue | null>(null);

function applyThemeToDom(theme: ThemeMode) {
  const el = document.documentElement;
  if (theme === 'dark') {
    el.classList.add('dark');
  } else {
    el.classList.remove('dark');
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#07090F' : '#F4F6FA');
  }
  try {
    localStorage.setItem('ac_theme', theme);
  } catch {
    // ignore
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<HydratedData | null>(null);
  const [nowMillis, setNowMillis] = useState<number>(() => Date.now());
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState(true);
  const [activePage, setActivePage] = useState<AppPage>(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('page');
      if (p === 'bookings' || p === 'dashboard' || p === 'settings') return p;
    } catch {
      // Ignore
    }
    return 'dashboard';
  });
  const [recoveredSessionsCount, setRecoveredSessionsCount] = useState(0);
  const [backupReminderDismissed, setBackupReminderDismissed] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [upcomingBookings, setUpcomingBookings] = useState<BookingRecordDoc[]>([]);
  const [reminderPrefs, setReminderPrefs] = useState<ReminderPreferences>(() => loadReminderPrefs());

  const hiddenAtRef = useRef<number | null>(null);
  const dataRef = useRef<HydratedData | null>(null);
  const currentUserRef = useRef<UserAccount | null>(null);
  const initialBookingsLoadedRef = useRef(false);
  const seenBookingIdsRef = useRef<Set<string>>(new Set());

  dataRef.current = data;

  const currentUser = useMemo(() => {
    if (!data || !currentUserId) return null;
    return data.users.find((u) => u.id === currentUserId) ?? null;
  }, [data, currentUserId]);
  currentUserRef.current = currentUser;

  // Encrypted Club Cloud Vault sync state (strictly paired Owner/Brother devices only)
  const [cloudVaultAuthorized, setCloudVaultAuthorized] = useState(false);
  const [cloudVaultServerKeyId, setCloudVaultServerKeyId] = useState<string | null>(null);
  const [cloudVaultSyncing, setCloudVaultSyncing] = useState(false);
  const [cloudVaultLastSyncMillis, setCloudVaultLastSyncMillis] = useState<number | null>(() =>
    getLocalVaultLastSyncMillis()
  );
  const cloudVaultAuthorizedRef = useRef(false);
  const initialManifestCheckedRef = useRef(false);
  const lastPushedSigRef = useRef<string>('');
  const isPullingVaultRef = useRef(false);
  const isPushingVaultRef = useRef(false);
  const skipNextPushRef = useRef(false);
  cloudVaultAuthorizedRef.current = cloudVaultAuthorized;

  const computeVaultSig = (d: HydratedData): string => {
    const sMax = d.sessions.reduce((m, x) => Math.max(m, x.updatedAtMillis || 0), 0);
    const pMax = d.payments.reduce((m, x) => Math.max(m, x.createdAtMillis || 0), 0);
    const cMax = d.customers.reduce((m, x) => Math.max(m, x.updatedAtMillis || 0), 0);
    const qMax = d.queue.reduce((m, x) => Math.max(m, x.addedAtMillis || 0), 0);
    const eMax = d.expenses.reduce((m, x) => Math.max(m, x.createdAtMillis || 0), 0);
    const gMax = d.dailyClosings.reduce((m, x) => Math.max(m, x.updatedAtMillis || 0), 0);
    const uMax = d.users.reduce((m, x) => Math.max(m, x.createdAtMillis || 0), 0);
    const stMax = d.stations.reduce((m, x) => Math.max(m, x.maintenance ? 1 : 0), 0);
    return [
      d.settings.updatedAtMillis,
      d.sessions.length, sMax,
      d.payments.length, pMax,
      d.customers.length, cMax,
      d.queue.length, qMax,
      d.expenses.length, eMax,
      d.dailyClosings.length, gMax,
      d.users.length, uMax,
      d.auditLogs.length,
      stMax,
    ].join('|');
  };

  const showToast = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = generateId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Hydrate database once on boot
  useEffect(() => {
    let active = true;
    hydrateAndSeedDatabase()
      .then((hydrated) => {
        if (!active) return;
        setData(hydrated);
        applyThemeToDom(hydrated.settings.theme);
        const recovered = hydrated.sessions.filter(
          (s) => s.status === 'running' || s.status === 'paused'
        ).length;
        setRecoveredSessionsCount(recovered);
        setReady(true);
      })
      .catch(() => {
        if (!active) return;
        showToast('Could not open local storage.', 'error');
      });
    return () => {
      active = false;
    };
  }, [showToast]);

  // Track whether this device holds the club's locked Master Encryption Key
  useEffect(() => {
    const unsub = subscribeClubVaultStatus((status) => {
      if (!status.loading) {
        setCloudVaultAuthorized(status.authorized);
        setCloudVaultServerKeyId(status.serverKeyId);
        if (!status.authorized) {
          initialManifestCheckedRef.current = false;
        }
      }
    });
    return () => unsub();
  }, []);

  // Unlock Web Audio on user interaction + handle Service Worker notification click / bell messages
  useEffect(() => {
    unlockNotificationAudio();

    const onPrefsChanged = (e: Event) => {
      const detail = (e as CustomEvent<ReminderPreferences>).detail;
      setReminderPrefs(detail ?? loadReminderPrefs());
    };
    window.addEventListener('ac-reminder-prefs-changed', onPrefsChanged);

    const onSwMessage = (e: MessageEvent) => {
      const msg = e.data as { type?: string; page?: AppPage; tone?: 'session-done' | 'session-10m' | 'booking' } | undefined;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'NAVIGATE_PAGE' && msg.page) {
        setActivePage(msg.page);
      } else if (msg.type === 'PLAY_BELL' && msg.tone) {
        playBellRing(msg.tone);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      window.removeEventListener('ac-reminder-prefs-changed', onPrefsChanged);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, []);

  // Keep Service Worker background notification config & periodic sync up to date
  useEffect(() => {
    if (!ready || !data) return;
    syncSwAlertConfig({
      ownerAlertsActive: true,
      notificationsEnabled: data.settings.notificationsEnabled,
      sessionAlerts: reminderPrefs.sessionAlerts,
      bookingAlerts: reminderPrefs.bookingAlerts,
      authorizedKeyId: cloudVaultAuthorized ? cloudVaultServerKeyId : null,
    });
    if (data.settings.notificationsEnabled) {
      void registerPeriodicBackgroundSync();
    }
  }, [
    cloudVaultAuthorized,
    cloudVaultServerKeyId,
    data,
    data?.settings.notificationsEnabled,
    ready,
    reminderPrefs.bookingAlerts,
    reminderPrefs.sessionAlerts,
  ]);

  // Sync running session target timers to Service Worker so alerts fire even when minimized/backgrounded
  useEffect(() => {
    if (!ready || !data) return;
    syncSwSessionTimers(data.sessions);
  }, [data, data?.sessions, ready]);

  // Persistent live online booking watcher (works even on PIN Lock Screen!)
  useEffect(() => {
    if (!ready) return;
    const todayKey = formatLocalDateKeyFromDate(new Date());
    const unsub = subscribeUpcomingBookings(
      todayKey,
      (list) => {
        const confirmed = list.filter((b) => b.status === 'confirmed');
        setUpcomingBookings(confirmed);
        markSwBookingsSeen(confirmed.map((b) => b.id));

        if (!initialBookingsLoadedRef.current) {
          confirmed.forEach((b) => seenBookingIdsRef.current.add(b.id));
          initialBookingsLoadedRef.current = true;
          return;
        }

        if (!reminderPrefs.bookingAlerts) {
          confirmed.forEach((b) => seenBookingIdsRef.current.add(b.id));
          return;
        }

        for (const b of confirmed) {
          if (!seenBookingIdsRef.current.has(b.id)) {
            seenBookingIdsRef.current.add(b.id);
            const who = b.lockedForThisDevice ? 'Encrypted Customer' : b.customerName;
            const range = formatSlotRange(b.startMinutes, b.endMinutes);
            playBellRing('booking');
            showToast(`Nayi Booking: ${b.stationName} · ${range} (${who})`, 'success');
            if (dataRef.current?.settings.notificationsEnabled) {
              void sendLocalNotification(
                `Nayi Online Booking! 🔔 — ${b.stationName}`,
                `${who} ne ${range} (${b.dateKey}) slot book kiya hai.`,
                `new-booking-${b.id}`,
                'bookings'
              );
            }
          }
        }
      },
      () => {
        // Offline / network errors handled silently
      }
    );
    return () => unsub();
  }, [ready, reminderPrefs.bookingAlerts, showToast]);

  const syncClubVaultNow = useCallback(
    async (options?: { expectedServerKeyId?: string | null; quiet?: boolean }): Promise<boolean> => {
      const cur = dataRef.current;
      if (!cur || isPushingVaultRef.current || isPullingVaultRef.current) return false;
      isPushingVaultRef.current = true;
      setCloudVaultSyncing(true);
      try {
        const res = await pushClubVaultSnapshot(cur, {
          expectedServerKeyId: options?.expectedServerKeyId,
        });
        if (res.status === 'ok') {
          lastPushedSigRef.current = computeVaultSig(cur);
          setCloudVaultLastSyncMillis(res.syncedAtMillis);
          if (!options?.quiet) {
            showToast('Saara club data encrypted cloud mein sync ho gaya!', 'success');
          }
          return true;
        }
        if (res.status === 'too_large' && !options?.quiet) {
          showToast('Data size limit se bara hai — backup download kar lein.', 'error');
        }
        return false;
      } catch {
        if (!options?.quiet) {
          showToast('Cloud sync fail ho gaya — internet check karein.', 'error');
        }
        return false;
      } finally {
        isPushingVaultRef.current = false;
        setCloudVaultSyncing(false);
      }
    },
    [showToast]
  );

  // Live pull from Encrypted Club Cloud Vault whenever a paired device logs in or another Owner updates data
  useEffect(() => {
    if (!ready || !cloudVaultAuthorized) return;
    const myDeviceId = getVaultDeviceId();
    let active = true;

    const unsub = subscribeClubVaultManifest(
      async (manifest) => {
        if (!active) return;
        const localVer = getLocalVaultVersion();
        initialManifestCheckedRef.current = true;

        if (!manifest) return;
        if (manifest.deviceId === myDeviceId && manifest.version <= localVer) return;
        if (manifest.version <= localVer) return;
        if (isPullingVaultRef.current || isPushingVaultRef.current) return;

        isPullingVaultRef.current = true;
        setCloudVaultSyncing(true);
        try {
          const pulled = await pullClubVaultSnapshot();
          if (!active) return;
          if (pulled.status === 'ok') {
            skipNextPushRef.current = true;
            await restoreFullDatabase(pulled.data);
            applyThemeToDom(pulled.data.settings.theme);
            lastPushedSigRef.current = computeVaultSig(pulled.data);
            setCloudVaultLastSyncMillis(pulled.updatedAtMillis);
            setData(pulled.data);
            setCurrentUserId((prev) => {
              if (prev && pulled.data.users.some((u) => u.id === prev)) return prev;
              const owner = pulled.data.users.find((u) => u.role === 'owner') ?? pulled.data.users[0];
              return owner?.id ?? null;
            });
            showToast(
              `Club data cloud se sync ho gaya (${pulled.data.sessions.length} sessions)!`,
              'success'
            );
          }
        } catch {
          // Keep existing local data intact on transient network failure
        } finally {
          isPullingVaultRef.current = false;
          if (active) setCloudVaultSyncing(false);
        }
      },
      () => {
        initialManifestCheckedRef.current = true;
      }
    );

    return () => {
      active = false;
      unsub();
    };
  }, [cloudVaultAuthorized, ready, showToast]);

  // Debounced auto-push on real data mutations (strictly paired Owner/Brother devices only)
  useEffect(() => {
    if (!ready || !data || !cloudVaultAuthorized) return;
    if (!initialManifestCheckedRef.current) return;
    if (skipNextPushRef.current) {
      skipNextPushRef.current = false;
      return;
    }
    const sig = computeVaultSig(data);
    if (sig === lastPushedSigRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const timer = window.setTimeout(() => {
      if (!cloudVaultAuthorizedRef.current) return;
      void syncClubVaultNow({ quiet: true });
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [cloudVaultAuthorized, data, ready, syncClubVaultNow]);

  // Live timer ticker + immediate recalc on visibilitychange / focus / pageshow
  useEffect(() => {
    const tick = () => setNowMillis(Date.now());
    const interval = window.setInterval(tick, 500);
    window.addEventListener('focus', tick);
    window.addEventListener('pageshow', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', tick);
      window.removeEventListener('pageshow', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);

  // Auto-Lock on background (visibilitychange / pagehide / focus)
  useEffect(() => {
    const checkAutoLockOnResume = () => {
      const current = dataRef.current;
      if (!current) return;
      const threshold = AUTO_LOCK_MS[current.settings.autoLock];
      if (threshold === null || hiddenAtRef.current === null) {
        hiddenAtRef.current = null;
        return;
      }
      const elapsed = Date.now() - hiddenAtRef.current;
      hiddenAtRef.current = null;
      if (elapsed >= threshold) {
        setIsLocked(true);
      }
    };

    const handleVisibility = () => {
      const current = dataRef.current;
      if (!current) return;
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
        if (current.settings.autoLock === 'immediate') {
          setIsLocked(true);
        }
      } else {
        setNowMillis(Date.now());
        checkAutoLockOnResume();
        triggerSwAlertSweepNow();
      }
    };

    const handlePageHide = () => {
      const current = dataRef.current;
      if (!current) return;
      hiddenAtRef.current = Date.now();
      if (current.settings.autoLock === 'immediate') {
        setIsLocked(true);
      }
    };

    const handleFocus = () => {
      setNowMillis(Date.now());
      checkAutoLockOnResume();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  // Target time & 10-minute remaining local browser + SW notifications (graceful, runs even when locked)
  useEffect(() => {
    if (!data) return;
    if (!reminderPrefs.sessionAlerts) return;
    for (const sess of data.sessions) {
      if (sess.status !== 'running') continue;
      const metrics = deriveSessionMetrics(sess, nowMillis);

      // 10-minute remaining alert (once per session)
      if (
        !sess.notifiedTenMin &&
        metrics.remainingSeconds > 0 &&
        metrics.remainingSeconds <= 600 &&
        metrics.targetSeconds > 600
      ) {
        const updated: GameSession = { ...sess, notifiedTenMin: true, updatedAtMillis: nowMillis };
        setData((prev) =>
          prev
            ? {
                ...prev,
                sessions: prev.sessions.map((s) => (s.id === sess.id ? updated : s)),
              }
            : prev
        );
        putItem('sessions', updated).catch(() => {});
        playBellRing('session-10m');
        const minsLeft = Math.max(1, Math.ceil(metrics.remainingSeconds / 60));
        showToast(`${sess.stationNameSnapshot}: ~${minsLeft} min left — remind next customer!`, 'info');
        if (data.settings.notificationsEnabled) {
          void sendLocalNotification(
            `${sess.stationNameSnapshot} — ${minsLeft}m Baqi 🔔`,
            `${sess.customerNameSnapshot} ka session ${minsLeft} min mein poora hone wala hai.`,
            `sess-10m-${sess.id}`,
            'dashboard'
          );
        }
      }

      if (!sess.notifiedTarget && metrics.billableSeconds >= metrics.targetSeconds) {
        const updated: GameSession = { ...sess, notifiedTarget: true, updatedAtMillis: nowMillis };
        setData((prev) =>
          prev
            ? {
                ...prev,
                sessions: prev.sessions.map((s) => (s.id === sess.id ? updated : s)),
              }
            : prev
        );
        putItem('sessions', updated).catch(() => {});
        playBellRing('session-done');
        showToast(`${sess.stationNameSnapshot}: ${sess.customerNameSnapshot} ka time poora ho gaya! 🔔`, 'info');
        if (data.settings.notificationsEnabled) {
          void sendLocalNotification(
            `Time Poora Ho Gaya 🔔 — ${sess.stationNameSnapshot}`,
            `${sess.customerNameSnapshot} ka ${sess.targetMinutes} min session complete ho chuka hai.`,
            `sess-done-${sess.id}`,
            'dashboard'
          );
        }
      }
    }
  }, [data, nowMillis, reminderPrefs.sessionAlerts, showToast]);

  const makeAuditEntry = useCallback(
    (
      action: string,
      entityType: AuditLogEntry['entityType'],
      entityId: string,
      details: string
    ): AuditLogEntry => {
      const actor = currentUserRef.current ?? dataRef.current?.users[0];
      return {
        id: generateId('aud'),
        timestampMillis: Date.now(),
        userId: actor?.id ?? 'system',
        userName: actor?.name ?? 'Owner',
        userRole: actor?.role ?? 'owner',
        action,
        entityType,
        entityId,
        details,
      };
    },
    []
  );

  const unlockWithUser = useCallback((user: UserAccount) => {
    setCurrentUserId(user.id);
    setIsLocked(false);
    hiddenAtRef.current = null;
    setNowMillis(Date.now());
  }, []);

  const lockApp = useCallback(() => {
    setIsLocked(true);
    hiddenAtRef.current = null;
  }, []);

  const toggleMaintenance = useCallback(
    async (stationId: StationId) => {
      const cur = dataRef.current;
      if (!cur) return;
      const st = cur.stations.find((s) => s.id === stationId);
      if (!st) return;
      if (st.activeSessionId) {
        showToast('End the active session before changing maintenance mode.', 'error');
        return;
      }
      const updated: Station = { ...st, maintenance: !st.maintenance };
      const audit = makeAuditEntry(
        updated.maintenance ? 'Station Maintenance On' : 'Station Maintenance Off',
        'session',
        stationId,
        `${st.name} marked ${updated.maintenance ? 'Maintenance' : 'Available'}.`
      );
      await runAtomicBatch([
        { type: 'put', store: 'stations', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              stations: prev.stations.map((s) => (s.id === stationId ? updated : s)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(`${st.name} is now ${updated.maintenance ? 'under Maintenance' : 'Available'}.`, 'info');
    },
    [makeAuditEntry, showToast]
  );

  const startSession = useCallback(
    async (input: StartSessionInput): Promise<GameSession | null> => {
      const cur = dataRef.current;
      if (!cur) return null;
      const trimmedName = input.customerName.trim();
      if (!trimmedName) {
        showToast('Customer name is required.', 'error');
        return null;
      }
      const station = cur.stations.find((s) => s.id === input.stationId);
      if (!station) return null;
      if (station.maintenance) {
        showToast(`${station.name} is in Maintenance mode.`, 'error');
        return null;
      }
      // Strictly prevent two active sessions on the same station
      const alreadyActive = cur.sessions.some(
        (s) => s.stationId === input.stationId && (s.status === 'running' || s.status === 'paused')
      );
      if (station.activeSessionId || alreadyActive) {
        showToast(`${station.name} already has an active session.`, 'error');
        return null;
      }

      const now = Date.now();
      const normName = trimmedName.toLowerCase().replace(/\s+/g, ' ');
      const trimmedPhone = input.customerPhone.trim();
      const existingCustomer = cur.customers.find((c) => c.normalizedName === normName);

      let customer: Customer;
      if (existingCustomer) {
        customer = {
          ...existingCustomer,
          phone: existingCustomer.phone || trimmedPhone,
          updatedAtMillis: now,
        };
      } else {
        customer = {
          id: generateId('cust'),
          name: trimmedName,
          normalizedName: normName,
          phone: trimmedPhone,
          notes: '',
          createdAtMillis: now,
          updatedAtMillis: now,
        };
      }

      const pkgPrice = getPackagePrice(cur.settings.pricing, input.playerType, input.packageMinutes);
      const actor = currentUserRef.current ?? cur.users[0];
      const session: GameSession = {
        id: generateId('sess'),
        stationId: input.stationId,
        stationNameSnapshot: station.name,
        customerId: customer.id,
        customerNameSnapshot: customer.name,
        customerPhoneSnapshot: trimmedPhone || customer.phone,
        playerType: input.playerType,
        packageMinutes: input.packageMinutes,
        packagePriceSnapshot: pkgPrice,
        currencySnapshot: cur.settings.currencyPrefix,
        targetMinutes: input.packageMinutes,
        extraMinutesAdded: 0,
        status: 'running',
        startTimeMillis: now,
        pausedAtMillis: null,
        totalPausedMillis: 0,
        endTimeMillis: null,
        billableSecondsFinal: null,
        pausedSecondsFinal: null,
        wallSecondsFinal: null,
        exactBillPaisaFinal: null,
        roundedBillFinal: null,
        discount: 0,
        extraCharge: 0,
        adjustmentReason: '',
        finalPayable: null,
        paymentStatus: 'unpaid',
        paidAmount: 0,
        paidAtMillis: null,
        lastPaymentMethod: null,
        notes: input.notes.trim(),
        createdByUserId: actor.id,
        createdByUserName: actor.name,
        notifiedTarget: false,
        updatedAtMillis: now,
      };

      const updatedStation: Station = { ...station, activeSessionId: session.id };
      const audit = makeAuditEntry(
        'Session Started',
        'session',
        session.id,
        `${station.name} · ${customer.name} · ${input.playerType} ${input.packageMinutes}m (${formatCurrency(pkgPrice, cur.settings.currencyPrefix)})`
      );

      const ops: Array<{ type: 'put' | 'delete'; store: 'customers' | 'sessions' | 'stations' | 'auditLogs' | 'queue'; value?: unknown; key?: IDBValidKey }> = [
        { type: 'put', store: 'customers', value: customer },
        { type: 'put', store: 'sessions', value: session },
        { type: 'put', store: 'stations', value: updatedStation },
        { type: 'put', store: 'auditLogs', value: audit },
      ];
      if (input.fromQueueId) {
        ops.push({ type: 'delete', store: 'queue', key: input.fromQueueId });
      }
      await runAtomicBatch(
        ops.map((o) =>
          o.type === 'put'
            ? { type: 'put' as const, store: o.store, value: o.value }
            : { type: 'delete' as const, store: o.store, key: o.key! }
        )
      );

      setData((prev) => {
        if (!prev) return prev;
        const customers = existingCustomer
          ? prev.customers.map((c) => (c.id === customer.id ? customer : c))
          : [customer, ...prev.customers];
        return {
          ...prev,
          customers: customers.sort((a, b) => b.updatedAtMillis - a.updatedAtMillis),
          sessions: [session, ...prev.sessions],
          stations: prev.stations.map((s) => (s.id === station.id ? updatedStation : s)),
          queue: input.fromQueueId ? prev.queue.filter((q) => q.id !== input.fromQueueId) : prev.queue,
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      setNowMillis(now);
      showToast(`${station.name} started for ${customer.name}.`, 'success');
      return session;
    },
    [makeAuditEntry, showToast]
  );

  const pauseSession = useCallback(
    async (sessionId: string) => {
      const cur = dataRef.current;
      if (!cur) return;
      const sess = cur.sessions.find((s) => s.id === sessionId);
      if (!sess || sess.status !== 'running') return;
      const now = Date.now();
      const updated: GameSession = {
        ...sess,
        status: 'paused',
        pausedAtMillis: now,
        updatedAtMillis: now,
      };
      const audit = makeAuditEntry(
        'Session Paused',
        'session',
        sessionId,
        `${sess.stationNameSnapshot} · ${sess.customerNameSnapshot}`
      );
      await runAtomicBatch([
        { type: 'put', store: 'sessions', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              sessions: prev.sessions.map((s) => (s.id === sessionId ? updated : s)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      setNowMillis(now);
      showToast(`${sess.stationNameSnapshot} paused.`, 'info');
    },
    [makeAuditEntry, showToast]
  );

  const resumeSession = useCallback(
    async (sessionId: string) => {
      const cur = dataRef.current;
      if (!cur) return;
      const sess = cur.sessions.find((s) => s.id === sessionId);
      if (!sess || sess.status !== 'paused' || sess.pausedAtMillis === null) return;
      const now = Date.now();
      const pauseDelta = Math.max(0, now - sess.pausedAtMillis);
      const updated: GameSession = {
        ...sess,
        status: 'running',
        pausedAtMillis: null,
        totalPausedMillis: sess.totalPausedMillis + pauseDelta,
        updatedAtMillis: now,
      };
      const audit = makeAuditEntry(
        'Session Resumed',
        'session',
        sessionId,
        `${sess.stationNameSnapshot} · ${sess.customerNameSnapshot} (paused ${Math.round(pauseDelta / 1000)}s)`
      );
      await runAtomicBatch([
        { type: 'put', store: 'sessions', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              sessions: prev.sessions.map((s) => (s.id === sessionId ? updated : s)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      setNowMillis(now);
      showToast(`${sess.stationNameSnapshot} resumed.`, 'success');
    },
    [makeAuditEntry, showToast]
  );

  const addExtraTime = useCallback(
    async (sessionId: string, minutes: number) => {
      const cur = dataRef.current;
      if (!cur || minutes <= 0) return;
      const sess = cur.sessions.find((s) => s.id === sessionId);
      if (!sess || sess.status === 'ended') return;
      const cleanMins = Math.round(minutes);
      const now = Date.now();
      const updated: GameSession = {
        ...sess,
        targetMinutes: sess.targetMinutes + cleanMins,
        extraMinutesAdded: sess.extraMinutesAdded + cleanMins,
        notifiedTarget: false,
        updatedAtMillis: now,
      };
      const audit = makeAuditEntry(
        'Extra Time Added',
        'session',
        sessionId,
        `${sess.stationNameSnapshot} · +${cleanMins}m (target now ${updated.targetMinutes}m at locked ${sess.packageMinutes}m rate)`
      );
      await runAtomicBatch([
        { type: 'put', store: 'sessions', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              sessions: prev.sessions.map((s) => (s.id === sessionId ? updated : s)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(`Added +${cleanMins}m to ${sess.stationNameSnapshot}.`, 'success');
    },
    [makeAuditEntry, showToast]
  );

  const endSession = useCallback(
    async (input: EndSessionInput): Promise<GameSession | null> => {
      const cur = dataRef.current;
      if (!cur) return null;
      const sess = cur.sessions.find((s) => s.id === input.sessionId);
      if (!sess || sess.status === 'ended') return null;

      const discount = Math.max(0, Math.round(input.discount));
      const extraCharge = Math.max(0, Math.round(input.extraCharge));
      if ((discount > 0 || extraCharge > 0) && !input.adjustmentReason.trim()) {
        showToast('Reason is required for discount or extra charge.', 'error');
        return null;
      }

      const now = Date.now();
      const metrics = deriveSessionMetrics(sess, now);
      const finalPayable = Math.max(0, metrics.roundedPkr - discount + extraCharge);

      const updated: GameSession = {
        ...sess,
        status: 'ended',
        endTimeMillis: now,
        pausedAtMillis: null,
        totalPausedMillis: metrics.pausedSeconds * 1000,
        billableSecondsFinal: metrics.billableSeconds,
        pausedSecondsFinal: metrics.pausedSeconds,
        wallSecondsFinal: metrics.wallSeconds,
        exactBillPaisaFinal: metrics.exactPaisa,
        roundedBillFinal: metrics.roundedPkr,
        discount,
        extraCharge,
        adjustmentReason: input.adjustmentReason.trim(),
        finalPayable,
        paymentStatus: finalPayable === 0 ? 'paid' : 'unpaid',
        paidAmount: 0,
        paidAtMillis: finalPayable === 0 ? now : null,
        updatedAtMillis: now,
      };

      const station = cur.stations.find((s) => s.id === sess.stationId);
      const updatedStation: Station | null = station ? { ...station, activeSessionId: null } : null;
      const audit = makeAuditEntry(
        'Session Ended',
        'session',
        sess.id,
        `${sess.stationNameSnapshot} · ${sess.customerNameSnapshot} · Final ${formatCurrency(finalPayable, sess.currencySnapshot)}${
          discount > 0 ? ` (disc -${discount})` : ''
        }${extraCharge > 0 ? ` (extra +${extraCharge})` : ''}`
      );

      const ops: Array<{ type: 'put'; store: 'sessions' | 'stations' | 'auditLogs'; value: unknown }> = [
        { type: 'put', store: 'sessions', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ];
      if (updatedStation) {
        ops.push({ type: 'put', store: 'stations', value: updatedStation });
      }
      await runAtomicBatch(ops);

      setData((prev) =>
        prev
          ? {
              ...prev,
              sessions: prev.sessions.map((s) => (s.id === sess.id ? updated : s)),
              stations: updatedStation
                ? prev.stations.map((s) => (s.id === updatedStation.id ? updatedStation : s))
                : prev.stations,
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      setNowMillis(now);
      return updated;
    },
    [makeAuditEntry, showToast]
  );

  const recordPayment = useCallback(
    async (input: RecordPaymentInput): Promise<GameSession | null> => {
      const cur = dataRef.current;
      if (!cur) return null;
      // Idempotency guard against duplicate submissions
      if (cur.payments.some((p) => p.idempotencyKey === input.idempotencyKey)) {
        return cur.sessions.find((s) => s.id === input.sessionId) ?? null;
      }
      const sess = cur.sessions.find((s) => s.id === input.sessionId);
      if (!sess || sess.status !== 'ended') return null;

      const remaining = getSessionRemaining(sess);
      const amount = Math.round(input.amount);
      if (amount <= 0) {
        showToast('Enter a valid payment amount.', 'error');
        return null;
      }
      if (amount > remaining) {
        showToast(`Amount cannot exceed remaining ${formatCurrency(remaining, sess.currencySnapshot)}.`, 'error');
        return null;
      }

      const now = Date.now();
      const actor = currentUserRef.current ?? cur.users[0];
      const payment: PaymentEntry = {
        id: generateId('pay'),
        idempotencyKey: input.idempotencyKey,
        sessionId: sess.id,
        customerId: sess.customerId,
        customerNameSnapshot: sess.customerNameSnapshot,
        amount,
        method: input.method,
        type: 'payment',
        note: input.note.trim(),
        createdAtMillis: now,
        recordedByUserId: actor.id,
        recordedByUserName: actor.name,
      };

      const newPaidAmount = sess.paidAmount + amount;
      const payable = getSessionPayable(sess);
      const isFullyPaid = newPaidAmount >= payable;
      const updatedSession: GameSession = {
        ...sess,
        paidAmount: newPaidAmount,
        paymentStatus: isFullyPaid ? 'paid' : 'partial',
        paidAtMillis: isFullyPaid ? now : sess.paidAtMillis,
        lastPaymentMethod: input.method,
        updatedAtMillis: now,
      };

      const audit = makeAuditEntry(
        isFullyPaid ? 'Bill Paid' : 'Partial Payment Recorded',
        'payment',
        payment.id,
        `${sess.customerNameSnapshot} · ${formatCurrency(amount, sess.currencySnapshot)} via ${input.method}`
      );

      await runAtomicBatch([
        { type: 'put', store: 'payments', value: payment },
        { type: 'put', store: 'sessions', value: updatedSession },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);

      setData((prev) =>
        prev
          ? {
              ...prev,
              payments: [payment, ...prev.payments],
              sessions: prev.sessions.map((s) => (s.id === sess.id ? updatedSession : s)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(
        isFullyPaid
          ? `Payment received (${formatCurrency(amount, sess.currencySnapshot)}) — moved to Paid Bills.`
          : `Partial payment of ${formatCurrency(amount, sess.currencySnapshot)} recorded.`,
        'success'
      );
      return updatedSession;
    },
    [makeAuditEntry, showToast]
  );

  const correctPayment = useCallback(
    async (input: CorrectPaymentInput): Promise<boolean> => {
      const cur = dataRef.current;
      const actor = currentUserRef.current;
      if (!cur || !actor || actor.role !== 'owner') {
        showToast('Only the Owner can correct payment entries.', 'error');
        return false;
      }
      const original = cur.payments.find((p) => p.id === input.paymentId);
      if (!original || original.type === 'reversal') {
        showToast('Cannot reverse this entry.', 'error');
        return false;
      }
      if (!input.reason.trim()) {
        showToast('Correction reason is required.', 'error');
        return false;
      }
      const alreadyReversed = cur.payments.some((p) => p.reversesPaymentId === original.id);
      if (alreadyReversed) {
        showToast('This payment entry has already been reversed.', 'error');
        return false;
      }
      const sess = cur.sessions.find((s) => s.id === original.sessionId);
      if (!sess) return false;
      const newAmount = Math.round(input.newAmount);
      if (newAmount < 0) {
        showToast('Corrected amount cannot be negative.', 'error');
        return false;
      }

      const now = Date.now();
      const reversal: PaymentEntry = {
        id: generateId('pay_rev'),
        idempotencyKey: generateId('idem'),
        sessionId: sess.id,
        customerId: sess.customerId,
        customerNameSnapshot: sess.customerNameSnapshot,
        amount: -original.amount,
        method: original.method,
        type: 'reversal',
        reversesPaymentId: original.id,
        note: `Reversal: ${input.reason.trim()}`,
        createdAtMillis: now,
        recordedByUserId: actor.id,
        recordedByUserName: actor.name,
      };

      const ops: Array<{ type: 'put'; store: 'payments' | 'sessions' | 'auditLogs'; value: unknown }> = [
        { type: 'put', store: 'payments', value: reversal },
      ];
      const addedPayments: PaymentEntry[] = [reversal];

      if (newAmount > 0) {
        const replacement: PaymentEntry = {
          id: generateId('pay_rep'),
          idempotencyKey: generateId('idem'),
          sessionId: sess.id,
          customerId: sess.customerId,
          customerNameSnapshot: sess.customerNameSnapshot,
          amount: newAmount,
          method: input.newMethod,
          type: 'replacement',
          note: `Corrected (${input.reason.trim()})`,
          createdAtMillis: now + 1,
          recordedByUserId: actor.id,
          recordedByUserName: actor.name,
        };
        ops.push({ type: 'put', store: 'payments', value: replacement });
        addedPayments.unshift(replacement);
      }

      const allSessionPayments = [...addedPayments, ...cur.payments.filter((p) => p.sessionId === sess.id)];
      const netPaid = Math.max(
        0,
        allSessionPayments.reduce((sum, p) => sum + p.amount, 0)
      );
      const payable = getSessionPayable(sess);
      const latestPositive = allSessionPayments
        .filter((p) => p.amount > 0 && !allSessionPayments.some((r) => r.reversesPaymentId === p.id))
        .sort((a, b) => b.createdAtMillis - a.createdAtMillis)[0];

      const updatedSession: GameSession = {
        ...sess,
        paidAmount: netPaid,
        paymentStatus: netPaid >= payable ? 'paid' : netPaid > 0 ? 'partial' : 'unpaid',
        paidAtMillis: netPaid >= payable ? now : null,
        lastPaymentMethod: latestPositive?.method ?? null,
        updatedAtMillis: now,
      };

      const audit = makeAuditEntry(
        'Payment Corrected',
        'payment',
        original.id,
        `${sess.customerNameSnapshot} · ${formatCurrency(original.amount, sess.currencySnapshot)} (${original.method}) → ${formatCurrency(newAmount, sess.currencySnapshot)} (${input.newMethod}) · Reason: ${input.reason.trim()}`
      );
      ops.push({ type: 'put', store: 'sessions', value: updatedSession });
      ops.push({ type: 'put', store: 'auditLogs', value: audit });

      await runAtomicBatch(ops);
      setData((prev) =>
        prev
          ? {
              ...prev,
              payments: [...addedPayments, ...prev.payments].sort((a, b) => b.createdAtMillis - a.createdAtMillis),
              sessions: prev.sessions.map((s) => (s.id === sess.id ? updatedSession : s)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast('Payment corrected with reversal entry recorded.', 'success');
      return true;
    },
    [makeAuditEntry, showToast]
  );

  const deletePayment = useCallback(
    async (paymentId: string): Promise<boolean> => {
      const cur = dataRef.current;
      const actor = currentUserRef.current;
      if (!cur || !actor || actor.role !== 'owner') {
        showToast('Only the Owner can delete payment entries.', 'error');
        return false;
      }
      const target = cur.payments.find((p) => p.id === paymentId);
      if (!target) return false;

      const sess = cur.sessions.find((s) => s.id === target.sessionId);
      const remainingPayments = cur.payments.filter(
        (p) => p.id !== paymentId && p.reversesPaymentId !== paymentId
      );
      const removedIds = new Set(
        cur.payments
          .filter((p) => p.id === paymentId || p.reversesPaymentId === paymentId)
          .map((p) => p.id)
      );

      const ops: Array<
        | { type: 'put'; store: 'sessions' | 'auditLogs'; value: unknown }
        | { type: 'delete'; store: 'payments'; key: IDBValidKey }
      > = [];
      for (const rid of removedIds) {
        ops.push({ type: 'delete', store: 'payments', key: rid });
      }

      let updatedSession: GameSession | null = null;
      if (sess) {
        const sessPayments = remainingPayments.filter((p) => p.sessionId === sess.id);
        const netPaid = Math.max(0, sessPayments.reduce((sum, p) => sum + p.amount, 0));
        const payable = getSessionPayable(sess);
        const latestPositive = sessPayments
          .filter((p) => p.amount > 0 && !sessPayments.some((r) => r.reversesPaymentId === p.id))
          .sort((a, b) => b.createdAtMillis - a.createdAtMillis)[0];
        updatedSession = {
          ...sess,
          paidAmount: netPaid,
          paymentStatus: netPaid >= payable ? 'paid' : netPaid > 0 ? 'partial' : 'unpaid',
          paidAtMillis: netPaid >= payable ? latestPositive?.createdAtMillis ?? Date.now() : null,
          lastPaymentMethod: latestPositive?.method ?? null,
          updatedAtMillis: Date.now(),
        };
        ops.push({ type: 'put', store: 'sessions', value: updatedSession });
      }

      const audit = makeAuditEntry(
        'Payment Deleted',
        'payment',
        paymentId,
        `${target.customerNameSnapshot} · ${formatCurrency(target.amount, cur.settings.currencyPrefix)} (${target.method}) deleted.`
      );
      ops.push({ type: 'put', store: 'auditLogs', value: audit });

      await runAtomicBatch(ops);
      setData((prev) =>
        prev
          ? {
              ...prev,
              payments: remainingPayments,
              sessions: updatedSession
                ? prev.sessions.map((s) => (s.id === updatedSession!.id ? updatedSession! : s))
                : prev.sessions,
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast('Payment entry deleted.', 'info');
      return true;
    },
    [makeAuditEntry, showToast]
  );

  const deleteSessionRecord = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const cur = dataRef.current;
      const actor = currentUserRef.current;
      if (!cur || !actor || actor.role !== 'owner') {
        showToast('Only the Owner can delete old bills.', 'error');
        return false;
      }
      const sess = cur.sessions.find((s) => s.id === sessionId);
      if (!sess) return false;
      if (sess.status !== 'ended') {
        showToast('End the active session before deleting it.', 'error');
        return false;
      }

      const linkedPayments = cur.payments.filter((p) => p.sessionId === sessionId);
      const ops: Array<
        | { type: 'delete'; store: 'sessions' | 'payments'; key: IDBValidKey }
        | { type: 'put'; store: 'auditLogs'; value: unknown }
      > = [{ type: 'delete', store: 'sessions', key: sessionId }];

      for (const lp of linkedPayments) {
        ops.push({ type: 'delete', store: 'payments', key: lp.id });
      }

      const audit = makeAuditEntry(
        'Bill Deleted',
        'session',
        sessionId,
        `${sess.customerNameSnapshot} · ${sess.stationNameSnapshot} · ${formatCurrency(getSessionPayable(sess), sess.currencySnapshot)} (${linkedPayments.length} payment entries removed)`
      );
      ops.push({ type: 'put', store: 'auditLogs', value: audit });

      await runAtomicBatch(ops);
      setData((prev) =>
        prev
          ? {
              ...prev,
              sessions: prev.sessions.filter((s) => s.id !== sessionId),
              payments: prev.payments.filter((p) => p.sessionId !== sessionId),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast('Bill record deleted.', 'info');
      return true;
    },
    [makeAuditEntry, showToast]
  );

  const addQueueItem = useCallback(
    async (item: Omit<QueueItem, 'id' | 'addedAtMillis'>) => {
      if (!item.customerName.trim()) {
        showToast('Customer name is required for waiting list.', 'error');
        return;
      }
      const entry: QueueItem = {
        ...item,
        customerName: item.customerName.trim(),
        phone: item.phone.trim(),
        notes: item.notes.trim(),
        id: generateId('queue'),
        addedAtMillis: Date.now(),
      };
      const audit = makeAuditEntry(
        'Added to Waiting List',
        'queue',
        entry.id,
        `${entry.customerName} · ${entry.playerType} ${entry.packageMinutes}m`
      );
      await runAtomicBatch([
        { type: 'put', store: 'queue', value: entry },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              queue: [...prev.queue, entry],
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(`${entry.customerName} added to Waiting List.`, 'success');
    },
    [makeAuditEntry, showToast]
  );

  const removeQueueItem = useCallback(
    async (queueId: string) => {
      const cur = dataRef.current;
      if (!cur) return;
      const item = cur.queue.find((q) => q.id === queueId);
      const audit = makeAuditEntry(
        'Removed from Waiting List',
        'queue',
        queueId,
        item?.customerName ?? 'Queue entry removed'
      );
      await runAtomicBatch([
        { type: 'delete', store: 'queue', key: queueId },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              queue: prev.queue.filter((q) => q.id !== queueId),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
    },
    [makeAuditEntry]
  );

  const updateCustomer = useCallback(
    async (id: string, updates: { name: string; phone: string; notes: string }) => {
      const cur = dataRef.current;
      if (!cur) return;
      const existing = cur.customers.find((c) => c.id === id);
      if (!existing) return;
      const name = updates.name.trim();
      if (!name) {
        showToast('Customer name is required.', 'error');
        return;
      }
      const updated: Customer = {
        ...existing,
        name,
        normalizedName: name.toLowerCase().replace(/\s+/g, ' '),
        phone: updates.phone.trim(),
        notes: updates.notes.trim(),
        updatedAtMillis: Date.now(),
      };
      const audit = makeAuditEntry('Customer Updated', 'customer', id, `${existing.name} → ${name}`);
      await runAtomicBatch([
        { type: 'put', store: 'customers', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              customers: prev.customers
                .map((c) => (c.id === id ? updated : c))
                .sort((a, b) => b.updatedAtMillis - a.updatedAtMillis),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast('Customer updated.', 'success');
    },
    [makeAuditEntry, showToast]
  );

  const deleteCustomer = useCallback(
    async (id: string) => {
      const cur = dataRef.current;
      if (!cur) return;
      const existing = cur.customers.find((c) => c.id === id);
      if (!existing) return;
      const audit = makeAuditEntry('Customer Deleted', 'customer', id, existing.name);
      await runAtomicBatch([
        { type: 'delete', store: 'customers', key: id },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              customers: prev.customers.filter((c) => c.id !== id),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast('Customer removed from directory.', 'info');
    },
    [makeAuditEntry, showToast]
  );

  const addExpense = useCallback(
    async (input: {
      dateKey: string;
      category: ExpenseCategory;
      description: string;
      amount: number;
      method: PaymentMethod;
    }) => {
      const cur = dataRef.current;
      if (!cur) return;
      const amount = Math.round(input.amount);
      if (amount <= 0) {
        showToast('Enter a valid expense amount.', 'error');
        return;
      }
      const actor = currentUserRef.current ?? cur.users[0];
      const entry: ExpenseEntry = {
        id: generateId('exp'),
        dateKey: input.dateKey,
        category: input.category,
        description: input.description.trim(),
        amount,
        method: input.method,
        createdAtMillis: Date.now(),
        recordedByUserId: actor.id,
        recordedByUserName: actor.name,
      };
      const audit = makeAuditEntry(
        'Expense Added',
        'expense',
        entry.id,
        `${entry.category} · ${formatCurrency(entry.amount, cur.settings.currencyPrefix)} (${entry.method})`
      );
      await runAtomicBatch([
        { type: 'put', store: 'expenses', value: entry },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              expenses: [entry, ...prev.expenses].sort((a, b) => b.createdAtMillis - a.createdAtMillis),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast('Expense recorded.', 'success');
    },
    [makeAuditEntry, showToast]
  );

  const deleteExpense = useCallback(
    async (id: string) => {
      const cur = dataRef.current;
      if (!cur) return;
      const existing = cur.expenses.find((e) => e.id === id);
      const audit = makeAuditEntry(
        'Expense Deleted',
        'expense',
        id,
        existing ? `${existing.category} · ${formatCurrency(existing.amount, cur.settings.currencyPrefix)}` : id
      );
      await runAtomicBatch([
        { type: 'delete', store: 'expenses', key: id },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              expenses: prev.expenses.filter((e) => e.id !== id),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast('Expense deleted.', 'info');
    },
    [makeAuditEntry, showToast]
  );

  const saveDailyClosing = useCallback(
    async (dateKey: string, actualCashCounted: number | null, notes: string) => {
      const rec: DailyClosingRecord = {
        dateKey,
        actualCashCounted,
        notes: notes.trim(),
        updatedAtMillis: Date.now(),
      };
      await putItem('dailyClosings', rec);
      setData((prev) => {
        if (!prev) return prev;
        const exists = prev.dailyClosings.some((d) => d.dateKey === dateKey);
        return {
          ...prev,
          dailyClosings: exists
            ? prev.dailyClosings.map((d) => (d.dateKey === dateKey ? rec : d))
            : [...prev.dailyClosings, rec],
        };
      });
    },
    []
  );

  const updateStationName = useCallback(
    async (stationId: StationId, name: string) => {
      const cur = dataRef.current;
      if (!cur) return;
      const trimmed = name.trim();
      if (!trimmed) return;
      const st = cur.stations.find((s) => s.id === stationId);
      if (!st) return;
      const updated: Station = { ...st, name: trimmed };
      const audit = makeAuditEntry('Console Renamed', 'settings', stationId, `${st.name} → ${trimmed}`);
      await runAtomicBatch([
        { type: 'put', store: 'stations', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              stations: prev.stations.map((s) => (s.id === stationId ? updated : s)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(`Console renamed to ${trimmed}.`, 'success');
    },
    [makeAuditEntry, showToast]
  );

  const updatePricing = useCallback(
    async (pricing: PricingRates) => {
      const cur = dataRef.current;
      if (!cur) return;
      const updated: AppSettings = {
        ...cur.settings,
        pricing: {
          single30: Math.max(1, Math.round(pricing.single30)),
          single60: Math.max(1, Math.round(pricing.single60)),
          double30: Math.max(1, Math.round(pricing.double30)),
          double60: Math.max(1, Math.round(pricing.double60)),
        },
        updatedAtMillis: Date.now(),
      };
      const audit = makeAuditEntry(
        'Pricing Updated',
        'settings',
        'pricing',
        `1P: ${updated.pricing.single30}/${updated.pricing.single60} · 2P: ${updated.pricing.double30}/${updated.pricing.double60}`
      );
      await runAtomicBatch([
        { type: 'put', store: 'settings', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev ? { ...prev, settings: updated, auditLogs: [audit, ...prev.auditLogs] } : prev
      );
      showToast('Pricing updated for future sessions.', 'success');
    },
    [makeAuditEntry, showToast]
  );

  const updateClubSettings = useCallback(
    async (
      partial: Partial<
        Pick<
          AppSettings,
          'clubName' | 'currencyPrefix' | 'currencyCode' | 'autoLock' | 'theme' | 'notificationsEnabled' | 'lastBackupAtMillis'
        >
      >
    ) => {
      const cur = dataRef.current;
      if (!cur) return;
      const updated: AppSettings = {
        ...cur.settings,
        ...partial,
        updatedAtMillis: Date.now(),
      };
      if (partial.theme) {
        applyThemeToDom(partial.theme);
      }
      const audit = makeAuditEntry('Settings Updated', 'settings', 'app-settings', Object.keys(partial).join(', '));
      await runAtomicBatch([
        { type: 'put', store: 'settings', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev ? { ...prev, settings: updated, auditLogs: [audit, ...prev.auditLogs] } : prev
      );
    },
    [makeAuditEntry]
  );

  const changeUserPin = useCallback(
    async (userId: string, newPin: string) => {
      const cur = dataRef.current;
      if (!cur) return;
      if (!/^\d{4}$/.test(newPin)) {
        showToast('PIN must be exactly 4 digits.', 'error');
        return;
      }
      const user = cur.users.find((u) => u.id === userId);
      if (!user) return;
      const salt = generateSaltHex(16);
      const hash = await hashPinWithSalt(newPin, salt);
      const updated: UserAccount = { ...user, pinSalt: salt, pinHash: hash };
      const audit = makeAuditEntry('PIN Changed', 'security', userId, `PIN updated for ${user.name}.`);
      await runAtomicBatch([
        { type: 'put', store: 'users', value: updated },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) => (u.id === userId ? updated : u)),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(`PIN updated for ${user.name}.`, 'success');
    },
    [makeAuditEntry, showToast]
  );

  const addStaffAccount = useCallback(
    async (name: string, role: UserRole, pin: string): Promise<UserAccount | null> => {
      const cur = dataRef.current;
      if (!cur) return null;
      const trimmed = name.trim();
      if (!trimmed) {
        showToast('Account name is required.', 'error');
        return null;
      }
      if (!/^\d{4}$/.test(pin)) {
        showToast('PIN must be exactly 4 digits.', 'error');
        return null;
      }
      const salt = generateSaltHex(16);
      const hash = await hashPinWithSalt(pin, salt);
      const user: UserAccount = {
        id: generateId('user'),
        name: trimmed,
        role,
        pinSalt: salt,
        pinHash: hash,
        createdAtMillis: Date.now(),
      };
      const audit = makeAuditEntry('Account Added', 'security', user.id, `${user.name} (${user.role})`);
      await runAtomicBatch([
        { type: 'put', store: 'users', value: user },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              users: [...prev.users, user],
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(`${user.name} account created.`, 'success');
      return user;
    },
    [makeAuditEntry, showToast]
  );

  const removeUserAccount = useCallback(
    async (userId: string): Promise<boolean> => {
      const cur = dataRef.current;
      if (!cur) return false;
      const user = cur.users.find((u) => u.id === userId);
      if (!user) return false;
      const remainingOwners = cur.users.filter((u) => u.role === 'owner' && u.id !== userId);
      if (user.role === 'owner' && remainingOwners.length === 0) {
        showToast('Cannot remove the only Owner account.', 'error');
        return false;
      }
      const audit = makeAuditEntry('Account Removed', 'security', userId, `${user.name} (${user.role})`);
      await runAtomicBatch([
        { type: 'delete', store: 'users', key: userId },
        { type: 'put', store: 'auditLogs', value: audit },
      ]);
      setData((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.filter((u) => u.id !== userId),
              auditLogs: [audit, ...prev.auditLogs],
            }
          : prev
      );
      showToast(`${user.name} removed.`, 'info');
      return true;
    },
    [makeAuditEntry, showToast]
  );

  const exportBackupJson = useCallback(async () => {
    const cur = dataRef.current;
    if (!cur) return;
    const now = Date.now();
    const updatedSettings: AppSettings = { ...cur.settings, lastBackupAtMillis: now, updatedAtMillis: now };
    const audit = makeAuditEntry('Backup Exported', 'backup', 'json-backup', 'Full JSON backup downloaded.');
    const nextData: HydratedData = {
      ...cur,
      settings: updatedSettings,
      auditLogs: [audit, ...cur.auditLogs],
    };
    const payload = buildBackupPayload(nextData);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const stamp = new Date(now).toISOString().slice(0, 10);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `abdullah-console-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);

    await runAtomicBatch([
      { type: 'put', store: 'settings', value: updatedSettings },
      { type: 'put', store: 'auditLogs', value: audit },
    ]);
    setData(nextData);
    setBackupReminderDismissed(true);
    showToast('Backup exported successfully.', 'success');
  }, [makeAuditEntry, showToast]);

  const inspectBackupJson = useCallback((rawText: string): RestoreValidationResult => {
    return validateBackupJson(rawText);
  }, []);

  const applyBackupRestore = useCallback(
    async (restored: HydratedData) => {
      const audit = makeAuditEntry('Backup Restored', 'backup', 'json-restore', `${restored.sessions.length} sessions restored.`);
      const next: HydratedData = {
        ...restored,
        auditLogs: [audit, ...restored.auditLogs],
      };
      await restoreFullDatabase(next);
      applyThemeToDom(next.settings.theme);
      setData(next);
      const stillActiveOwner = next.users.find((u) => u.id === currentUserId) ?? next.users.find((u) => u.role === 'owner') ?? next.users[0];
      setCurrentUserId(stillActiveOwner?.id ?? null);
      showToast('Backup restored successfully.', 'success');
    },
    [currentUserId, makeAuditEntry, showToast]
  );

  const resetAllSystemData = useCallback(
    async (ownerPin: string): Promise<boolean> => {
      if (!data || !currentUser || currentUser.role !== 'owner') {
        showToast('Sirf Owner pora system reset kar sakta hai. Staff ko permission nahi hai.', 'error');
        return false;
      }
      if (!/^\d{4}$/.test(ownerPin)) {
        showToast('Owner ka 4-digit PIN likhein.', 'error');
        return false;
      }
      const valid = await verifyPin(ownerPin, currentUser.pinSalt, currentUser.pinHash);
      if (!valid) {
        showToast('Owner PIN ghalat hai. System reset nahi hua.', 'error');
        return false;
      }

      const cleanStations: Station[] = data.stations.map((st) => ({
        ...st,
        maintenance: false,
        activeSessionId: null,
      }));
      const cleanSettings: AppSettings = {
        ...data.settings,
        lastBackupAtMillis: null,
        updatedAtMillis: Date.now(),
      };
      const audit = makeAuditEntry(
        'Full System Reset',
        'security',
        'system-reset',
        'All sessions, bills, payments, customers, waiting list, expenses, and Galla records cleared by Owner.'
      );
      const wiped: HydratedData = {
        settings: cleanSettings,
        stations: cleanStations,
        users: data.users,
        customers: [],
        sessions: [],
        payments: [],
        queue: [],
        expenses: [],
        dailyClosings: [],
        auditLogs: [audit],
      };

      await restoreFullDatabase(wiped);
      setData(wiped);
      setRecoveredSessionsCount(0);
      setActivePage('dashboard');
      void syncClubLiveStatus(cleanSettings, cleanStations, []).catch(() => {});
      showToast('Poora system reset ho gaya — sab purana data clear ho chuka hai.', 'success');
      return true;
    },
    [data, currentUser, makeAuditEntry, showToast]
  );

  // Sync public zero-PII station status & rates to Firestore for the Fixed Booking QR page
  const lastLiveSyncHashRef = useRef<string>('');
  useEffect(() => {
    if (!ready || !data) return;
    const payload = getStationLivePayload(data.settings, data.stations, data.sessions);
    const hash = JSON.stringify(payload);
    if (hash === lastLiveSyncHashRef.current) return;

    const timer = window.setTimeout(() => {
      void syncClubLiveStatus(data.settings, data.stations, data.sessions)
        .then(() => {
          lastLiveSyncHashRef.current = hash;
        })
        .catch(() => {
          // Offline or transient failure — core app continues unaffected
        });
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [ready, data]);

  const pendingStats = useMemo(() => {
    if (!data) return { count: 0, total: 0, paidCount: 0 };
    let count = 0;
    let total = 0;
    let paidCount = 0;
    for (const s of data.sessions) {
      if (s.status !== 'ended') continue;
      if (s.paymentStatus === 'paid') {
        paidCount += 1;
      } else {
        const rem = getSessionRemaining(s);
        if (rem > 0) {
          count += 1;
          total += rem;
        }
      }
    }
    return { count, total, paidCount };
  }, [data]);

  const fallbackData: HydratedData = data ?? {
    settings: {
      id: 'app-settings',
      clubName: 'Abdullah Console',
      currencyPrefix: 'Rs.',
      currencyCode: 'PKR',
      pricing: { single30: 100, single60: 200, double30: 250, double60: 400 },
      autoLock: '2m',
      theme: 'dark',
      lastBackupAtMillis: null,
      notificationsEnabled: false,
      updatedAtMillis: 0,
    },
    stations: [],
    users: [],
    customers: [],
    sessions: [],
    payments: [],
    queue: [],
    expenses: [],
    dailyClosings: [],
    auditLogs: [],
  };

  return (
    <AppContext.Provider
      value={{
        ready,
        nowMillis,
        data: fallbackData,
        currentUser,
        isLocked,
        activePage,
        setActivePage,
        recoveredSessionsCount,
        dismissRecoveryBanner: () => setRecoveredSessionsCount(0),
        backupReminderDismissed,
        dismissBackupReminder: () => setBackupReminderDismissed(true),
        toasts,
        showToast,
        dismissToast,
        unlockWithUser,
        lockApp,
        toggleMaintenance,
        startSession,
        pauseSession,
        resumeSession,
        addExtraTime,
        endSession,
        recordPayment,
        correctPayment,
        deletePayment,
        deleteSessionRecord,
        addQueueItem,
        removeQueueItem,
        updateCustomer,
        deleteCustomer,
        addExpense,
        deleteExpense,
        saveDailyClosing,
        updateStationName,
        updatePricing,
        updateClubSettings,
        changeUserPin,
        addStaffAccount,
        removeUserAccount,
        exportBackupJson,
        inspectBackupJson,
        applyBackupRestore,
        resetAllSystemData,
        syncClubVaultNow,
        cloudVaultSyncing,
        cloudVaultLastSyncMillis,
        cloudVaultAuthorized,
        upcomingBookings,
        pendingCount: pendingStats.count,
        pendingTotalPkr: pendingStats.total,
        paidCount: pendingStats.paidCount,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
