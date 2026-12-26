import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck2,
  Clock3,
  Download,
  Gamepad2,
  Lock,
  MessageCircle,
  Pause,
  Play,
  Plus,
  QrCode,
  Square,
  Trash2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useApp } from '../hooks/useAppState';
import {
  formatReadableDate,
  formatSlotRange,
  subscribeClubVaultStatus,
  subscribeUpcomingBookings,
  updateBookingStatusAtomic,
  type BookingRecordDoc,
  type ClubVaultStatus,
} from '../services/bookings';
import type { GameSession, PackageMinutes, PlayerType, QueueItem, Station, StationId } from '../types';
import {
  deriveSessionMetrics,
  formatCurrency,
  formatDateLabel,
  formatDateTime,
  formatDurationClock,
  formatDurationShort,
  formatExactFromPaisa,
  formatHours,
  getSessionPayable,
  getSessionRemaining,
  toLocalDateKey,
  todayDateKey,
} from '../utils/billing';

interface DashboardProps {
  onOpenStart: (stationId?: StationId, queueItem?: QueueItem) => void;
  onOpenQr: (station: Station) => void;
  onOpenAddTime: (session: GameSession) => void;
  onOpenEnd: (session: GameSession) => void;
  onOpenSessionDetail: (sessionId: string) => void;
  onOpenTenMinReminder: (params: {
    session: GameSession;
    minutesLeft: number;
    nextCustomer: QueueItem | null;
  }) => void;
  onShareBookingWhatsApp: (booking: BookingRecordDoc) => void;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export const Dashboard: React.FC<DashboardProps> = ({
  onOpenStart,
  onOpenQr,
  onOpenAddTime,
  onOpenEnd,
  onOpenSessionDetail,
  onOpenTenMinReminder,
  onShareBookingWhatsApp,
}) => {
  const {
    data,
    currentUser,
    nowMillis,
    setActivePage,
    lockApp,
    toggleMaintenance,
    startSession,
    pauseSession,
    resumeSession,
    addQueueItem,
    removeQueueItem,
    recoveredSessionsCount,
    dismissRecoveryBanner,
    backupReminderDismissed,
    dismissBackupReminder,
    exportBackupJson,
    pendingTotalPkr,
    showToast,
  } = useApp();

  const [showQueueForm, setShowQueueForm] = useState(false);
  const [qName, setQName] = useState('');
  const [qPhone, setQPhone] = useState('');
  const [qPlayer, setQPlayer] = useState<PlayerType>('1P');
  const [qPkg, setQPkg] = useState<PackageMinutes>(30);
  const [qStation, setQStation] = useState<StationId | 'any'>('any');
  const [qNotes, setQNotes] = useState('');
  const [dismissedTenMinIds, setDismissedTenMinIds] = useState<Record<string, boolean>>({});
  const [onlineBookings, setOnlineBookings] = useState<BookingRecordDoc[]>([]);
  const [vaultStatus, setVaultStatus] = useState<ClubVaultStatus>({
    loading: true,
    serverKeyId: null,
    localKeyId: null,
    authorized: false,
    integrated: false,
  });
  const [cancelBookingTarget, setCancelBookingTarget] = useState<BookingRecordDoc | null>(null);
  const [busyBookingId, setBusyBookingId] = useState<string | null>(null);

  const p = data.settings.currencyPrefix;
  const todayKey = todayDateKey();

  // Track whether this device holds Abdullah's paired Owner Key
  useEffect(() => {
    const unsubVault = subscribeClubVaultStatus((status) => {
      setVaultStatus(status);
      if (!status.loading && !status.authorized) {
        setOnlineBookings([]);
      }
    });
    return () => unsubVault();
  }, []);

  // Real-time online bookings displayed directly inside the Waiting List (paired devices only)
  useEffect(() => {
    const unsub = subscribeUpcomingBookings(
      todayKey,
      (list) => {
        setOnlineBookings(list.filter((b) => b.status === 'confirmed'));
      },
      () => {
        // Offline or transient error — keep UI smooth
      }
    );
    return () => unsub();
  }, [todayKey]);

  const handleStartFromBooking = async (b: BookingRecordDoc) => {
    setBusyBookingId(b.id);
    try {
      const pkg: PackageMinutes = b.durationMinutes === 30 ? 30 : 60;
      const created = await startSession({
        stationId: b.stationId,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        playerType: b.playerType,
        packageMinutes: pkg,
        notes: `${b.notes ? `${b.notes} · ` : ''}Booked ${formatSlotRange(b.startMinutes, b.endMinutes)}`,
      });
      if (!created) return;
      await updateBookingStatusAtomic(b, 'started');
      showToast(`${b.stationName} timer ${b.customerName} ke liye start ho gaya!`, 'success');
    } catch {
      showToast('Booking status update nahi ho saka.', 'error');
    } finally {
      setBusyBookingId(null);
    }
  };

  const handleConfirmCancelBooking = async () => {
    if (!cancelBookingTarget) return;
    setBusyBookingId(cancelBookingTarget.id);
    try {
      await updateBookingStatusAtomic(cancelBookingTarget, 'cancelled');
      showToast('Booking cancel ho gayi — slot dobara free ho gaya!', 'success');
    } catch {
      showToast('Cancel nahi ho saka. Internet check karein.', 'error');
    } finally {
      setBusyBookingId(null);
      setCancelBookingTarget(null);
    }
  };

  const tenMinEndingAlerts = useMemo(() => {
    const list: Array<{ session: GameSession; minutesLeft: number; nextCustomer: QueueItem | null }> = [];
    for (const sess of data.sessions) {
      if (sess.status !== 'running') continue;
      if (dismissedTenMinIds[sess.id]) continue;
      const metrics = deriveSessionMetrics(sess, nowMillis);
      if (metrics.remainingSeconds > 0 && metrics.remainingSeconds <= 600 && metrics.targetSeconds > 600) {
        const preferred =
          data.queue.find((q) => q.preferredStation === sess.stationId) ?? data.queue[0] ?? null;
        list.push({
          session: sess,
          minutesLeft: Math.max(1, Math.ceil(metrics.remainingSeconds / 60)),
          nextCustomer: preferred,
        });
      }
    }
    return list;
  }, [data.sessions, data.queue, dismissedTenMinIds, nowMillis]);

  const completedSessions = useMemo(
    () => data.sessions.filter((s) => s.status === 'ended'),
    [data.sessions]
  );

  const showWeeklyBackupBanner = useMemo(() => {
    if (backupReminderDismissed) return false;
    if (completedSessions.length === 0) return false;
    if (!data.settings.lastBackupAtMillis) return true;
    return nowMillis - data.settings.lastBackupAtMillis >= WEEK_MS;
  }, [backupReminderDismissed, completedSessions.length, data.settings.lastBackupAtMillis, nowMillis]);

  // Today's KPI calculations
  const todayKpis = useMemo(() => {
    const todayEnded = completedSessions.filter((s) => {
      const refTime = s.endTimeMillis ?? s.startTimeMillis;
      return toLocalDateKey(refTime) === todayKey;
    });
    const totalBilled = todayEnded.reduce((sum, s) => sum + getSessionPayable(s), 0);
    const totalGamingSeconds = todayEnded.reduce((sum, s) => sum + (s.billableSecondsFinal ?? 0), 0);

    // Payments received today (includes settlements of older pending bills + reversals)
    const received = data.payments
      .filter((pay) => toLocalDateKey(pay.createdAtMillis) === todayKey)
      .reduce((sum, pay) => sum + pay.amount, 0);

    const expenses = data.expenses
      .filter((exp) => exp.dateKey === todayKey)
      .reduce((sum, exp) => sum + exp.amount, 0);

    return {
      totalBilled,
      received: Math.max(0, received),
      expenses,
      netCashProfit: Math.max(0, received) - expenses,
      totalGamingSeconds,
    };
  }, [completedSessions, data.payments, data.expenses, todayKey]);

  const recentTransactions = useMemo(
    () =>
      completedSessions
        .slice()
        .sort((a, b) => (b.endTimeMillis ?? b.startTimeMillis) - (a.endTimeMillis ?? a.startTimeMillis))
        .slice(0, 8),
    [completedSessions]
  );

  const handleAddQueue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qName.trim()) return;
    await addQueueItem({
      customerName: qName,
      phone: qPhone,
      playerType: qPlayer,
      packageMinutes: qPkg,
      preferredStation: qStation,
      notes: qNotes,
    });
    setQName('');
    setQPhone('');
    setQPlayer('1P');
    setQPkg(30);
    setQStation('any');
    setQNotes('');
    setShowQueueForm(false);
  };

  const renderStationCard = (station: Station) => {
    const activeSession = station.activeSessionId
      ? data.sessions.find((s) => s.id === station.activeSessionId) ?? null
      : null;
    const isRunning = activeSession?.status === 'running';
    const isPaused = activeSession?.status === 'paused';
    const isMaint = !activeSession && station.maintenance;
    const metrics = activeSession ? deriveSessionMetrics(activeSession, nowMillis) : null;

    const statusMeta = isRunning
      ? { label: 'Running', color: 'text-blue-600 dark:text-blue-400', dot: 'bg-blue-500' }
      : isPaused
        ? { label: 'Paused', color: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-500' }
        : isMaint
          ? { label: 'Maintenance', color: 'text-red-600 dark:text-red-400', dot: 'bg-red-500' }
          : { label: 'Available', color: 'text-emerald-600 dark:text-emerald-400', dot: 'bg-emerald-500' };

    return (
      <section
        key={station.id}
        className={`rounded-2xl bg-white dark:bg-[#0D111C] border transition-colors p-5 sm:p-6 flex flex-col justify-between ${
          metrics?.isOvertime && isRunning
            ? 'border-red-500/50 dark:border-red-500/50'
            : isRunning
              ? 'border-blue-500/35 dark:border-blue-500/35'
              : isPaused
                ? 'border-amber-500/35 dark:border-amber-500/35'
                : 'border-slate-200 dark:border-white/[0.08]'
        }`}
      >
        <div>
          {/* Top row */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
                {station.name}
              </h2>
              <p className={`mt-0.5 text-xs font-semibold flex items-center gap-1.5 ${statusMeta.color}`}>
                <Gamepad2 className="w-3.5 h-3.5" />
                <span>{statusMeta.label}</span>
                {activeSession && (
                  <>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-slate-600 dark:text-slate-300 font-medium">
                      {activeSession.playerType} · {activeSession.packageMinutes}m rate
                    </span>
                  </>
                )}
              </p>
            </div>

            {!activeSession && (
              <button
                type="button"
                onClick={() => toggleMaintenance(station.id)}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                  isMaint
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                    : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                {isMaint ? 'Set Available' : 'Maintenance'}
              </button>
            )}
          </div>

          {activeSession && metrics ? (
            <div className="mt-5">
              {/* Customer name */}
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  {activeSession.customerNameSnapshot}
                </p>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  Target {activeSession.targetMinutes}m
                </span>
              </div>

              {/* Large monospace live timer */}
              <div className="mt-2 flex items-baseline justify-between gap-3 flex-wrap">
                <div
                  className={`text-4xl sm:text-[42px] font-mono tabular-nums font-bold tracking-tight leading-none ${
                    metrics.isOvertime
                      ? 'text-red-600 dark:text-red-400'
                      : isPaused
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {formatDurationClock(metrics.billableSeconds)}
                </div>

                <div className="text-right">
                  <p className="text-2xl font-mono tabular-nums font-bold text-blue-600 dark:text-blue-400 leading-none">
                    {formatCurrency(metrics.roundedPkr, activeSession.currencySnapshot)}
                  </p>
                  <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-1">
                    Exact {formatExactFromPaisa(metrics.exactPaisa, activeSession.currencySnapshot)}
                  </p>
                </div>
              </div>

              {/* Progress bar */}
              <div className="mt-4">
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      metrics.isOvertime
                        ? 'bg-red-500'
                        : isPaused
                          ? 'bg-amber-500'
                          : 'bg-gradient-to-r from-blue-500 to-violet-500'
                    }`}
                    style={{ width: `${metrics.progressPct}%` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>
                    Paused: {formatDurationShort(metrics.pausedSeconds)}
                  </span>
                  {metrics.isOvertime ? (
                    <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Overtime +{formatDurationShort(metrics.overtimeSeconds)}
                    </span>
                  ) : (
                    <span>{formatDurationShort(metrics.remainingSeconds)} left</span>
                  )}
                </div>
              </div>

              {/* Controls */}
              <div className="mt-5 grid grid-cols-3 gap-2">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => pauseSession(activeSession.id)}
                    className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/25 text-amber-700 dark:text-amber-300 text-sm font-semibold transition-colors"
                  >
                    <Pause className="w-4 h-4" />
                    Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => resumeSession(activeSession.id)}
                    className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors"
                  >
                    <Play className="w-4 h-4" />
                    Resume
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onOpenAddTime(activeSession)}
                  className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600/12 hover:bg-blue-600/20 border border-blue-500/25 text-blue-700 dark:text-blue-300 text-sm font-semibold transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Time
                </button>

                <button
                  type="button"
                  onClick={() => onOpenEnd(activeSession)}
                  className="min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors"
                >
                  <Square className="w-3.5 h-3.5" />
                  End
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-8 mb-2 flex flex-col items-start gap-4">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {isMaint
                  ? 'This station is temporarily paused for maintenance.'
                  : 'Ready for the next session. Exact per-second billing applies automatically.'}
              </p>
              <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  disabled={isMaint}
                  onClick={() => onOpenStart(station.id)}
                  className="min-h-[48px] flex-1 sm:flex-initial px-6 inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold transition-all whitespace-nowrap"
                >
                  <Play className="w-4 h-4" />
                  Start Session
                </button>
                <button
                  type="button"
                  disabled={isMaint}
                  onClick={() => onOpenQr(station)}
                  className="min-h-[48px] flex-1 sm:flex-initial px-5 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-blue-600/15 hover:text-blue-700 dark:hover:text-blue-300 border border-slate-200 dark:border-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <QrCode className="w-4 h-4" />
                  Show QR
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-6">
      {/* Hero Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            {data.settings.clubName}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {formatDateLabel(todayKey)}
            <span className="mx-2" aria-hidden="true">·</span>
            <span>{currentUser?.name ?? 'Owner'}</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span className="capitalize">{currentUser?.role ?? 'owner'}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActivePage('bookings')}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-violet-600/15 hover:bg-violet-600/25 border border-violet-500/30 text-violet-700 dark:text-violet-300 text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <CalendarCheck2 className="w-4 h-4" />
            Booking QR
          </button>
          <button
            type="button"
            onClick={() => onOpenStart()}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Session
          </button>
          <button
            type="button"
            onClick={lockApp}
            className="hidden sm:inline-flex min-h-[44px] items-center gap-1.5 px-4 rounded-xl bg-slate-200/80 dark:bg-white/[0.06] hover:bg-slate-300/80 dark:hover:bg-white/[0.1] text-sm font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap"
          >
            <Lock className="w-4 h-4" />
            Lock
          </button>
        </div>
      </div>

      {/* 10-Minute Remaining Alerts for Next Waiting Customer */}
      {tenMinEndingAlerts.map((alert) => (
        <div
          key={alert.session.id}
          className="rounded-2xl bg-violet-600/12 border border-violet-500/35 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-violet-900 dark:text-violet-100">
              {alert.session.stationNameSnapshot}: ~{alert.minutesLeft} min left ({alert.session.customerNameSnapshot})
            </p>
            <p className="text-xs text-violet-700 dark:text-violet-300 mt-0.5">
              {alert.nextCustomer
                ? `Next in Waiting List: ${alert.nextCustomer.customerName}${alert.nextCustomer.phone ? ` (${alert.nextCustomer.phone})` : ''}`
                : 'Send a quick heads-up reminder to the active player.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenTenMinReminder(alert)}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              {alert.nextCustomer ? 'Remind Next (WhatsApp)' : 'Remind Player'}
            </button>
            <button
              type="button"
              onClick={() =>
                setDismissedTenMinIds((prev) => ({ ...prev, [alert.session.id]: true }))
              }
              aria-label="Dismiss 10 minute alert"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-violet-700 dark:text-violet-300 hover:bg-violet-500/15"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ))}

      {/* Recovery Banner */}
      {recoveredSessionsCount > 0 && (
        <div className="rounded-2xl bg-blue-600/10 border border-blue-500/25 px-4 py-3 flex items-center justify-between gap-3">
          <div className="text-sm text-blue-800 dark:text-blue-200">
            Recovered <strong>{recoveredSessionsCount}</strong> active{' '}
            {recoveredSessionsCount === 1 ? 'session' : 'sessions'} with live timestamps synced.
          </div>
          <button
            type="button"
            onClick={dismissRecoveryBanner}
            aria-label="Dismiss recovery notice"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-blue-700 dark:text-blue-300 hover:bg-blue-500/15"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Weekly Backup Reminder Banner */}
      {showWeeklyBackupBanner && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-amber-800 dark:text-amber-200">
            {data.settings.lastBackupAtMillis
              ? 'It has been 7+ days since your last backup. Save a fresh JSON copy to stay protected.'
              : 'You have completed sessions with no backup yet. Save a JSON backup copy now.'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportBackupJson}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Backup Now
            </button>
            <button
              type="button"
              onClick={dismissBackupReminder}
              aria-label="Dismiss backup reminder"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Two PS5 Stations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {data.stations.map(renderStationCard)}
      </div>

      {/* Today's 6 KPI Cards */}
      <section>
        <h2 className="text-sm font-semibold text-slate-600 dark:text-slate-400 mb-3">
          Today&apos;s Overview
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Total Billed</p>
            <p className="mt-1.5 text-lg sm:text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
              {formatCurrency(todayKpis.totalBilled, p)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActivePage('paid')}
            className="text-left rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] hover:border-emerald-500/40 p-4 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-500 dark:text-slate-400">Received</p>
              <ArrowUpRight className="w-3.5 h-3.5 text-emerald-500 opacity-70 group-hover:opacity-100" />
            </div>
            <p className="mt-1.5 text-lg sm:text-xl font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
              {formatCurrency(todayKpis.received, p)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActivePage('pending')}
            className="text-left rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] hover:border-amber-500/40 p-4 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-500 dark:text-slate-400">Pending (All)</p>
              <ArrowUpRight className="w-3.5 h-3.5 text-amber-500 opacity-70 group-hover:opacity-100" />
            </div>
            <p className="mt-1.5 text-lg sm:text-xl font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400">
              {formatCurrency(pendingTotalPkr, p)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActivePage('expenses')}
            className="text-left rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] hover:border-red-500/40 p-4 transition-colors group"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs text-slate-500 dark:text-slate-400">Expenses</p>
              <ArrowUpRight className="w-3.5 h-3.5 text-red-500 opacity-70 group-hover:opacity-100" />
            </div>
            <p className="mt-1.5 text-lg sm:text-xl font-mono tabular-nums font-bold text-red-600 dark:text-red-400">
              {formatCurrency(todayKpis.expenses, p)}
            </p>
          </button>

          <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Net Cash Profit</p>
            <p
              className={`mt-1.5 text-lg sm:text-xl font-mono tabular-nums font-bold ${
                todayKpis.netCashProfit >= 0
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {formatCurrency(todayKpis.netCashProfit, p)}
            </p>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">Gaming Hours</p>
            <p className="mt-1.5 text-lg sm:text-xl font-mono tabular-nums font-bold text-violet-600 dark:text-violet-400">
              {formatHours(todayKpis.totalGamingSeconds)}
            </p>
          </div>
        </div>
      </section>

      {/* Bottom 2-Column Area: Waiting List + Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Waiting List (Queue) */}
        <section className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-violet-500" />
              <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
                Waiting List
              </h2>
              {(data.queue.length > 0 || onlineBookings.length > 0) && (
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  ({data.queue.length + onlineBookings.length})
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowQueueForm((v) => !v)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-violet-600/12 hover:bg-violet-600/20 text-violet-700 dark:text-violet-300 text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {showQueueForm ? 'Close' : 'Add Customer'}
            </button>
          </div>

          {showQueueForm && (
            <form onSubmit={handleAddQueue} className="mb-4 pb-4 border-b border-slate-200 dark:border-white/[0.08] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={qName}
                  onChange={(e) => setQName(e.target.value)}
                  placeholder="Customer name *"
                  className="min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                />
                <input
                  type="tel"
                  value={qPhone}
                  onChange={(e) => setQPhone(e.target.value)}
                  placeholder="Phone (optional)"
                  className="min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <select
                  value={qPlayer}
                  onChange={(e) => setQPlayer(e.target.value as PlayerType)}
                  className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-2.5 text-sm"
                >
                  <option value="1P">1P</option>
                  <option value="2P">2P</option>
                </select>
                <select
                  value={qPkg}
                  onChange={(e) => setQPkg(Number(e.target.value) as PackageMinutes)}
                  className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-2.5 text-sm"
                >
                  <option value={30}>30m</option>
                  <option value={60}>60m</option>
                </select>
                <select
                  value={qStation}
                  onChange={(e) => setQStation(e.target.value as StationId | 'any')}
                  className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-2.5 text-sm"
                >
                  <option value="any">Any PS5</option>
                  {data.stations.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </div>

              <input
                type="text"
                value={qNotes}
                onChange={(e) => setQNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              />

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors"
              >
                Add to Queue
              </button>
            </form>
          )}

          {/* Owner-only quiet notice when this device isn't paired with the club's Master Key */}
          {!vaultStatus.loading && !vaultStatus.authorized && currentUser?.role === 'owner' && (
            <div className="mb-3 rounded-xl bg-amber-500/[0.07] border border-amber-500/25 px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300">
              <span className="truncate">Online bookings private hain (key pair nahi hai).</span>
              <button
                type="button"
                onClick={() => setActivePage('settings')}
                className="font-semibold underline whitespace-nowrap shrink-0"
              >
                Pair Key
              </button>
            </div>
          )}

          {/* Live Online Bookings & Pre-Bookings right inside Waiting List */}
          {onlineBookings.length > 0 && (
            <div className="mb-4 pb-3 border-b border-slate-200 dark:border-white/[0.08] space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
                  <CalendarCheck2 className="w-3.5 h-3.5" />
                  Online Bookings ({onlineBookings.length})
                </p>
                <button
                  type="button"
                  onClick={() => setActivePage('bookings')}
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  View All
                </button>
              </div>
              {onlineBookings.map((b) => {
                const isBusy = busyBookingId === b.id;
                const timeRange = formatSlotRange(b.startMinutes, b.endMinutes);
                const dateLabel = formatReadableDate(b.dateKey, 'roman');
                return (
                  <div
                    key={b.id}
                    className="rounded-xl bg-blue-600/[0.07] dark:bg-blue-500/[0.09] border border-blue-500/25 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                          {b.customerName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {b.customerPhone}
                        </p>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-blue-600 text-white shrink-0">
                        {b.stationName}
                      </span>
                    </div>
                    <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {dateLabel}
                      </span>
                      <span>·</span>
                      <span className="font-bold text-blue-700 dark:text-blue-300">{timeRange}</span>
                      <span>·</span>
                      <span>
                        {b.playerType} · {b.durationMinutes}m · {formatCurrency(b.estimatedPrice, b.currencyPrefix)}
                      </span>
                    </div>
                    {b.notes && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        Note: {b.notes}
                      </p>
                    )}
                    <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onShareBookingWhatsApp(b)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStartFromBooking(b)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold transition-colors"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Start
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setCancelBookingTarget(b)}
                        className="min-h-[36px] inline-flex items-center justify-center gap-1 rounded-lg bg-red-600/12 hover:bg-red-600/20 text-red-600 dark:text-red-400 text-[11px] font-semibold transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {data.queue.length === 0 ? (
            onlineBookings.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
                Waiting list is empty.
              </p>
            ) : (
              <p className="py-2 text-center text-xs text-slate-400">
                No walk-in queue customers.
              </p>
            )
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
              {data.queue.map((item) => {
                const waitMin = Math.max(0, Math.floor((nowMillis - item.addedAtMillis) / 60_000));
                const preferredName =
                  item.preferredStation === 'any'
                    ? 'Any'
                    : data.stations.find((s) => s.id === item.preferredStation)?.name ?? 'PS5';
                return (
                  <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {item.customerName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                        {item.playerType} · {item.packageMinutes}m · {preferredName} ·{' '}
                        <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                          <Clock3 className="w-3 h-3 inline" /> {waitMin}m
                        </span>
                      </p>
                      {item.notes && (
                        <p className="text-xs text-slate-400 mt-0.5 truncate">{item.notes}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenStart(undefined, item)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                      >
                        Start
                      </button>
                      <button
                        type="button"
                        onClick={() => removeQueueItem(item.id)}
                        aria-label={`Remove ${item.customerName}`}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Transactions */}
        <section className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              Recent Transactions
            </h2>
            <button
              type="button"
              onClick={() => setActivePage('sessions')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              View All
            </button>
          </div>

          {recentTransactions.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Completed sessions will appear here automatically.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
              {recentTransactions.map((sess) => {
                const payable = getSessionPayable(sess);
                const rem = getSessionRemaining(sess);
                return (
                  <button
                    key={sess.id}
                    type="button"
                    onClick={() => onOpenSessionDetail(sess.id)}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] -mx-2 px-2 rounded-xl transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {sess.customerNameSnapshot}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {sess.stationNameSnapshot}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        {sess.lastPaymentMethod ?? (rem > 0 ? 'Pending' : 'Settled')}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDateTime(sess.endTimeMillis ?? sess.startTimeMillis)}
                        </span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-white">
                        {formatCurrency(payable, sess.currencySnapshot)}
                      </p>
                      <p
                        className={`text-xs font-medium mt-0.5 ${
                          rem > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {rem > 0 ? `Pending ${formatCurrency(rem, sess.currencySnapshot)}` : 'Paid'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(cancelBookingTarget)}
        title="Booking Cancel Karein?"
        description={
          cancelBookingTarget
            ? `${cancelBookingTarget.customerName} (${cancelBookingTarget.stationName}, ${formatSlotRange(cancelBookingTarget.startMinutes, cancelBookingTarget.endMinutes)}) ki booking cancel ho jaye gi aur yeh slot dobara sab ke liye free ho jaye ga.`
            : ''
        }
        confirmLabel="Haan, Cancel Karein"
        destructive
        onCancel={() => setCancelBookingTarget(null)}
        onConfirm={handleConfirmCancelBooking}
      />
    </div>
  );
};
