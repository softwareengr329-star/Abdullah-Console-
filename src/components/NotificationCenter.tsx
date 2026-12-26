import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  DatabaseBackup,
  Gamepad2,
  Wallet,
  X,
} from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import {
  formatLocalDateKeyFromDate,
  formatSlotRange,
  subscribeUpcomingBookings,
  type BookingRecordDoc,
} from '../services/bookings';
import type { AppPage } from '../types';
import { deriveSessionMetrics, formatCurrency } from '../utils/billing';
import {
  getBookingStartMillis,
  getNotificationPermission,
  isNotificationSupported,
  loadReminderPrefs,
  playReminderChime,
  requestNotificationPermission,
  sendLocalNotification,
  type ReminderPreferences,
} from '../utils/notifications';

interface ReminderItem {
  id: string;
  tone: 'urgent' | 'warning' | 'info';
  title: string;
  detail: string;
  meta: string;
  targetPage: AppPage;
  icon: React.FC<{ className?: string }>;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const NotificationCenter: React.FC = () => {
  const {
    data,
    currentUser,
    nowMillis,
    pendingCount,
    pendingTotalPkr,
    setActivePage,
    updateClubSettings,
    showToast,
  } = useApp();

  const isOwner = currentUser?.role === 'owner';

  const [open, setOpen] = useState(false);
  const [bookings, setBookings] = useState<BookingRecordDoc[]>([]);
  const [prefs, setPrefs] = useState<ReminderPreferences>(() => loadReminderPrefs());
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );

  const initialBookingsLoadedRef = useRef(false);
  const seenBookingIdsRef = useRef<Set<string>>(new Set());
  const alertedUpcomingIdsRef = useRef<Set<string>>(new Set());
  const alertedOverdueIdsRef = useRef<Set<string>>(new Set());
  const alertedGallaDateRef = useRef<string>('');

  // Keep reminder preferences synchronized with Settings page toggles
  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<ReminderPreferences>).detail;
      if (detail) setPrefs(detail);
      else setPrefs(loadReminderPrefs());
    };
    window.addEventListener('ac-reminder-prefs-changed', onChange);
    return () => window.removeEventListener('ac-reminder-prefs-changed', onChange);
  }, []);

  // Subscribe to live upcoming online bookings for real-time staff/owner reminders
  useEffect(() => {
    const todayKey = formatLocalDateKeyFromDate(new Date());
    const unsub = subscribeUpcomingBookings(
      todayKey,
      (list) => {
        const confirmed = list.filter((b) => b.status === 'confirmed');
        setBookings(confirmed);

        if (!initialBookingsLoadedRef.current) {
          confirmed.forEach((b) => seenBookingIdsRef.current.add(b.id));
          initialBookingsLoadedRef.current = true;
          return;
        }

        if (!prefs.bookingAlerts) {
          confirmed.forEach((b) => seenBookingIdsRef.current.add(b.id));
          return;
        }

        for (const b of confirmed) {
          if (!seenBookingIdsRef.current.has(b.id)) {
            seenBookingIdsRef.current.add(b.id);
            const who = b.lockedForThisDevice ? 'Encrypted Customer' : b.customerName;
            const range = formatSlotRange(b.startMinutes, b.endMinutes);
            playReminderChime('booking');
            showToast(`Nayi Booking: ${b.stationName} · ${range} (${who})`, 'success');
            if (data.settings.notificationsEnabled) {
              sendLocalNotification(
                `Nayi Booking — ${b.stationName}`,
                `${who} ne ${range} (${b.dateKey}) slot book kiya hai.`,
                `new-booking-${b.id}`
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
  }, [data.settings.notificationsEnabled, prefs.bookingAlerts, showToast]);

  // Fire proactive 15-min upcoming booking, overdue booking, and 9 PM Galla reminders
  useEffect(() => {
    if (prefs.bookingAlerts) {
      for (const b of bookings) {
        if (b.status !== 'confirmed') continue;
        const startMs = getBookingStartMillis(b.dateKey, b.startMinutes);
        const diffMs = startMs - nowMillis;
        const who = b.lockedForThisDevice ? 'Customer' : b.customerName;
        const range = formatSlotRange(b.startMinutes, b.endMinutes);

        // 15 minutes before booking starts
        if (diffMs > 0 && diffMs <= 15 * 60 * 1000 && !alertedUpcomingIdsRef.current.has(b.id)) {
          alertedUpcomingIdsRef.current.add(b.id);
          const minsLeft = Math.max(1, Math.ceil(diffMs / 60_000));
          playReminderChime('booking');
          showToast(`${b.stationName} booking ${minsLeft} min mein shuru (${who})`, 'info');
          if (data.settings.notificationsEnabled) {
            sendLocalNotification(
              `${b.stationName} — Booking ${minsLeft}m mein`,
              `${who} ka slot ${range} par shuru hoga.`,
              `upcoming-booking-${b.id}`
            );
          }
        }

        // Booking time started (0 to 30 min overdue)
        if (diffMs <= 0 && diffMs >= -30 * 60 * 1000 && !alertedOverdueIdsRef.current.has(b.id)) {
          alertedOverdueIdsRef.current.add(b.id);
          showToast(`${b.stationName} booking ka time ho gaya hai (${who})`, 'info');
          if (data.settings.notificationsEnabled) {
            sendLocalNotification(
              `${b.stationName} — Booking Start Time`,
              `${who} ka booked time (${range}) shuru ho chuka hai.`,
              `overdue-booking-${b.id}`
            );
          }
        }
      }
    }

    if (prefs.gallaAlerts) {
      const nowDate = new Date(nowMillis);
      const todayKey = formatLocalDateKeyFromDate(nowDate);
      const isEvening = nowDate.getHours() >= 21;
      const hasClosingToday = data.dailyClosings.some((c) => c.dateKey === todayKey);
      const hasPaidToday = data.payments.some((p) => {
        const d = new Date(p.createdAtMillis);
        return formatLocalDateKeyFromDate(d) === todayKey;
      });
      if (isEvening && !hasClosingToday && hasPaidToday && alertedGallaDateRef.current !== todayKey) {
        alertedGallaDateRef.current = todayKey;
        if (data.settings.notificationsEnabled) {
          sendLocalNotification(
            'Daily Closing (Galla) Reminder',
            'Raat ke 9 baj gaye hain — aaj ka Galla close aur save karna na bhoolein.',
            `galla-${todayKey}`
          );
        }
      }
    }
  }, [bookings, data.dailyClosings, data.payments, data.settings.notificationsEnabled, nowMillis, prefs.bookingAlerts, prefs.gallaAlerts, showToast]);

  const reminders = useMemo<ReminderItem[]>(() => {
    const items: ReminderItem[] = [];

    // 1. Live session alerts (time completed / <= 10 min left)
    if (prefs.sessionAlerts) {
      for (const s of data.sessions) {
        if (s.status !== 'running') continue;
        const m = deriveSessionMetrics(s, nowMillis);
        if (m.remainingSeconds <= 0 && m.targetSeconds > 0) {
          items.push({
            id: `sess-over-${s.id}`,
            tone: 'urgent',
            title: `${s.stationNameSnapshot} time poora ho gaya`,
            detail: `${s.customerNameSnapshot} ka target time (${s.targetMinutes} min) complete ho chuka hai.`,
            meta: 'Live Session',
            targetPage: 'dashboard',
            icon: Gamepad2,
          });
        } else if (m.remainingSeconds > 0 && m.remainingSeconds <= 600 && m.targetSeconds > 600) {
          const mins = Math.max(1, Math.ceil(m.remainingSeconds / 60));
          items.push({
            id: `sess-10m-${s.id}`,
            tone: 'warning',
            title: `${s.stationNameSnapshot} · ~${mins} min baqi`,
            detail: `${s.customerNameSnapshot} ko inform karein ya agla customer ready rakhein.`,
            meta: 'Live Session',
            targetPage: 'dashboard',
            icon: Clock,
          });
        }
      }
    }

    // 2. Upcoming & overdue online booking reminders
    if (prefs.bookingAlerts) {
      for (const b of bookings) {
        if (b.status !== 'confirmed') continue;
        const startMs = getBookingStartMillis(b.dateKey, b.startMinutes);
        const diffMs = startMs - nowMillis;
        const who = b.lockedForThisDevice ? 'Encrypted Booking' : b.customerName;
        const range = formatSlotRange(b.startMinutes, b.endMinutes);

        if (diffMs <= 0 && diffMs >= -60 * 60 * 1000) {
          items.push({
            id: `book-due-${b.id}`,
            tone: 'urgent',
            title: `${b.stationName} booking time shuru`,
            detail: `${who} · ${range} — start session ya customer se rabta karein.`,
            meta: 'Online Booking',
            targetPage: 'bookings',
            icon: CalendarClock,
          });
        } else if (diffMs > 0 && diffMs <= 60 * 60 * 1000) {
          const mins = Math.max(1, Math.ceil(diffMs / 60_000));
          items.push({
            id: `book-soon-${b.id}`,
            tone: mins <= 15 ? 'warning' : 'info',
            title: `${b.stationName} booking ${mins} min mein`,
            detail: `${who} · ${range} — console ready rakhein.`,
            meta: 'Upcoming Booking',
            targetPage: 'bookings',
            icon: CalendarClock,
          });
        }
      }
    }

    // 3. Pending Payments (Udhaar) reminder
    if (prefs.pendingAlerts && pendingCount > 0) {
      items.push({
        id: 'pending-bills',
        tone: 'warning',
        title: `${pendingCount} pending bill${pendingCount === 1 ? '' : 's'} baki hain`,
        detail: `Kul ${formatCurrency(pendingTotalPkr, data.settings.currencyPrefix)} wasool karna baqi hai.`,
        meta: 'Payments',
        targetPage: 'pending',
        icon: AlertTriangle,
      });
    }

    // 4. Daily Closing (Galla) reminder after 9 PM
    if (prefs.gallaAlerts) {
      const nowDate = new Date(nowMillis);
      const todayKey = formatLocalDateKeyFromDate(nowDate);
      const hasClosingToday = data.dailyClosings.some((c) => c.dateKey === todayKey);
      const hasPaidToday = data.payments.some(
        (p) => formatLocalDateKeyFromDate(new Date(p.createdAtMillis)) === todayKey
      );
      if (nowDate.getHours() >= 21 && !hasClosingToday && hasPaidToday) {
        items.push({
          id: `galla-due-${todayKey}`,
          tone: 'info',
          title: 'Aaj ka Galla close karna baqi hai',
          detail: 'Cash ginti kar ke Daily Closing save kar lein.',
          meta: 'Daily Closing',
          targetPage: 'galla',
          icon: Wallet,
        });
      }
    }

    // 5. Owner-only Backup safety reminder (>7 days or never backed up with sessions)
    if (isOwner && prefs.backupAlerts && data.sessions.length > 0) {
      const last = data.settings.lastBackupAtMillis;
      if (!last || nowMillis - last > SEVEN_DAYS_MS) {
        items.push({
          id: 'backup-reminder',
          tone: 'info',
          title: !last ? 'Abhi tak backup save nahi hua' : 'Weekly backup due hai',
          detail: 'Settings mein ja kar Encrypted Backup download kar lein.',
          meta: 'Data Safety',
          targetPage: 'settings',
          icon: DatabaseBackup,
        });
      }
    }

    return items.filter((item) => !dismissedIds.includes(item.id));
  }, [
    bookings,
    data.dailyClosings,
    data.payments,
    data.sessions,
    data.settings.currencyPrefix,
    data.settings.lastBackupAtMillis,
    dismissedIds,
    isOwner,
    nowMillis,
    pendingCount,
    pendingTotalPkr,
    prefs,
  ]);

  const urgentOrWarnCount = reminders.length;

  const handleEnableBrowserAlerts = async () => {
    const result = await requestNotificationPermission();
    setPerm(result);
    if (result === 'granted') {
      await updateClubSettings({ notificationsEnabled: true });
      showToast('Phone / browser reminders on ho gaye!', 'success');
    } else if (result === 'denied') {
      showToast('Browser ne notifications block ki hui hain — settings se allow karein.', 'error');
    }
  };

  const openItem = (item: ReminderItem) => {
    setOpen(false);
    setActivePage(item.targetPage);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setPerm(getNotificationPermission());
          setOpen((v) => !v);
        }}
        aria-label="Reminders & notifications"
        className="relative min-h-[40px] min-w-[40px] sm:min-h-[44px] sm:min-w-[44px] inline-flex items-center justify-center rounded-xl bg-slate-200/70 dark:bg-white/[0.07] hover:bg-blue-500/15 hover:text-blue-600 dark:hover:text-blue-400 text-slate-700 dark:text-slate-200 transition-colors shrink-0"
      >
        {urgentOrWarnCount > 0 ? <BellRing className="w-4 h-4 sm:w-[18px] sm:h-[18px]" /> : <Bell className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />}
        {urgentOrWarnCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-mono font-bold tabular-nums flex items-center justify-center shadow-sm">
            {urgentOrWarnCount > 9 ? '9+' : urgentOrWarnCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/40 sm:bg-transparent"
            onClick={() => setOpen(false)}
          />
          <div className="fixed inset-x-3 top-16 sm:inset-x-auto sm:absolute sm:right-0 sm:top-[calc(100%+0.5rem)] z-50 sm:w-[360px] max-h-[75vh] flex flex-col rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/[0.1] shadow-2xl overflow-hidden">
            {/* Panel header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-white/[0.08]">
              <div>
                <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white">
                  Smart Reminders
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {reminders.length > 0
                    ? `${reminders.length} active alert${reminders.length === 1 ? '' : 's'}`
                    : 'Sab up-to-date hai'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {reminders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDismissedIds((prev) => [...prev, ...reminders.map((r) => r.id)])}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] whitespace-nowrap"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close reminders"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Optional browser notification opt-in strip */}
            {isNotificationSupported() && (!data.settings.notificationsEnabled || perm !== 'granted') && (
              <div className="px-4 py-2.5 bg-blue-500/[0.08] border-b border-slate-200 dark:border-white/[0.06] flex items-center justify-between gap-3">
                <p className="text-[11px] text-slate-700 dark:text-slate-200 leading-snug">
                  Phone / desktop alerts on karein taake booking ya time alert miss na ho.
                </p>
                <button
                  type="button"
                  onClick={handleEnableBrowserAlerts}
                  className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold whitespace-nowrap shrink-0"
                >
                  Enable
                </button>
              </div>
            )}

            {/* Reminder rows */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-white/[0.06]">
              {reminders.length === 0 ? (
                <div className="px-5 py-10 text-center space-y-2">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    Sab set hai!
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Sessions, bookings, pending bills aur Galla ke reminders yahan auto show honge.
                  </p>
                </div>
              ) : (
                reminders.map((item) => {
                  const Icon = item.icon;
                  const iconColor =
                    item.tone === 'urgent'
                      ? 'text-red-500 dark:text-red-400'
                      : item.tone === 'warning'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-blue-600 dark:text-blue-400';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openItem(item)}
                      className="w-full px-4 py-3.5 text-left hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors flex items-start gap-3"
                    >
                      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white leading-snug">
                          {item.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          {item.detail}
                        </p>
                        <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                          {item.meta}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer shortcut to Settings */}
            <div className="px-4 py-2.5 border-t border-slate-200 dark:border-white/[0.08] flex items-center justify-between text-[11px]">
              <span className="text-slate-500 dark:text-slate-400">
                Reminders customize karein
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setActivePage('settings');
                }}
                className="font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Settings
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
