import React, { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Clock3, MessageCircle, Search, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useApp } from '../hooks/useAppState';
import type { GameSession, PlayerType, StationId } from '../types';
import {
  formatCurrency,
  formatDateTime,
  formatDurationShort,
  getSessionPayable,
  getSessionRemaining,
  shiftDateKey,
  toLocalDateKey,
  todayDateKey,
} from '../utils/billing';

type SessionTab = 'pending' | 'paid' | 'all';

interface SessionsPageProps {
  initialTab: SessionTab;
  onReceivePayment: (session: GameSession) => void;
  onShareWhatsApp: (session: GameSession) => void;
  onOpenDetail: (sessionId: string) => void;
}

export const SessionsPage: React.FC<SessionsPageProps> = ({
  initialTab,
  onReceivePayment,
  onShareWhatsApp,
  onOpenDetail,
}) => {
  const { data, currentUser, deleteSessionRecord, setActivePage, pendingCount, pendingTotalPkr, paidCount } = useApp();
  const isOwner = currentUser?.role === 'owner';
  const [search, setSearch] = useState('');
  const [consoleFilter, setConsoleFilter] = useState<'all' | StationId>('all');
  const [playerFilter, setPlayerFilter] = useState<'all' | PlayerType>('all');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'yesterday' | 'week'>('all');
  const [deletingSession, setDeletingSession] = useState<GameSession | null>(null);

  const tab: SessionTab = initialTab;
  const p = data.settings.currencyPrefix;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const today = todayDateKey();
    const yesterday = shiftDateKey(today, -1);
    const weekAgo = shiftDateKey(today, -6);

    return data.sessions
      .filter((s) => s.status === 'ended')
      .filter((s) => {
        if (tab === 'pending') return getSessionRemaining(s) > 0;
        if (tab === 'paid') return s.paymentStatus === 'paid' && getSessionRemaining(s) === 0;
        return true;
      })
      .filter((s) => (consoleFilter === 'all' ? true : s.stationId === consoleFilter))
      .filter((s) => (playerFilter === 'all' ? true : s.playerType === playerFilter))
      .filter((s) => {
        if (dateFilter === 'all') return true;
        const dk = toLocalDateKey(s.endTimeMillis ?? s.startTimeMillis);
        if (dateFilter === 'today') return dk === today;
        if (dateFilter === 'yesterday') return dk === yesterday;
        return dk >= weekAgo && dk <= today;
      })
      .filter((s) => {
        if (!q) return true;
        return (
          s.customerNameSnapshot.toLowerCase().includes(q) ||
          s.customerPhoneSnapshot.toLowerCase().includes(q) ||
          s.stationNameSnapshot.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.endTimeMillis ?? b.startTimeMillis) - (a.endTimeMillis ?? a.startTimeMillis));
  }, [data.sessions, tab, search, consoleFilter, playerFilter, dateFilter]);

  return (
    <div className="space-y-5">
      {/* Tab switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] overflow-x-auto">
          <button
            type="button"
            onClick={() => setActivePage('pending')}
            className={`min-h-[42px] px-4 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
              tab === 'pending'
                ? 'bg-white dark:bg-[#192236] text-amber-600 dark:text-amber-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Pending ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setActivePage('paid')}
            className={`min-h-[42px] px-4 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
              tab === 'paid'
                ? 'bg-white dark:bg-[#192236] text-emerald-600 dark:text-emerald-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Paid Bills ({paidCount})
          </button>
          <button
            type="button"
            onClick={() => setActivePage('sessions')}
            className={`min-h-[42px] px-4 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
              tab === 'all'
                ? 'bg-white dark:bg-[#192236] text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            All Sessions
          </button>
        </div>

        {tab === 'pending' && pendingTotalPkr > 0 && (
          <p className="text-sm font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
            Total Pending: {formatCurrency(pendingTotalPkr, p)}
          </p>
        )}
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <div className="sm:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, phone, console..."
            className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] pl-10 pr-3.5 text-sm"
          />
        </div>
        <select
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value as 'all' | 'today' | 'yesterday' | 'week')}
          className="sm:col-span-3 min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] px-3 text-sm"
        >
          <option value="all">All Dates</option>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">Last 7 Days</option>
        </select>
        <select
          value={consoleFilter}
          onChange={(e) => setConsoleFilter(e.target.value as 'all' | StationId)}
          className="sm:col-span-2 min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] px-3 text-sm"
        >
          <option value="all">All PS5</option>
          {data.stations.map((st) => (
            <option key={st.id} value={st.id}>
              {st.name}
            </option>
          ))}
        </select>
        <select
          value={playerFilter}
          onChange={(e) => setPlayerFilter(e.target.value as 'all' | PlayerType)}
          className="sm:col-span-2 min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] px-3 text-sm"
        >
          <option value="all">1P & 2P</option>
          <option value="1P">1P Only</option>
          <option value="2P">2P Only</option>
        </select>
      </div>

      {/* Results list */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-10 text-center">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {tab === 'pending'
              ? 'No pending bills. All clear!'
              : tab === 'paid'
                ? 'No paid bills match your filter.'
                : 'No completed sessions found.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filtered.map((sess) => {
            const payable = getSessionPayable(sess);
            const remaining = getSessionRemaining(sess);
            const isPaid = remaining === 0;
            const prefix = sess.currencySnapshot || p;

            return (
              <div
                key={sess.id}
                className={`rounded-2xl bg-white dark:bg-[#0D111C] border p-5 flex flex-col justify-between gap-4 ${
                  isPaid
                    ? 'border-slate-200 dark:border-white/[0.08]'
                    : 'border-amber-500/35 dark:border-amber-500/35'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenDetail(sess.id)}
                  className="text-left w-full"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white truncate">
                        {sess.customerNameSnapshot}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {sess.stationNameSnapshot}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        {sess.playerType} · {sess.packageMinutes}m rate
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDurationShort(sess.billableSecondsFinal ?? 0)}
                        </span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-xl font-mono tabular-nums font-bold ${
                          isPaid
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {formatCurrency(isPaid ? payable : remaining, prefix)}
                      </p>
                      <p className="text-xs font-medium mt-0.5 inline-flex items-center gap-1 justify-end text-slate-500 dark:text-slate-400">
                        {isPaid ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                            Paid
                          </>
                        ) : (
                          <>
                            <Clock3 className="w-3.5 h-3.5 text-amber-500" />
                            {sess.paidAmount > 0 ? 'Partial' : 'Unpaid'}
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {isPaid && sess.paidAtMillis ? (
                    <p className="mt-3 text-xs font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      Paid at: {formatDateTime(sess.paidAtMillis)}
                      {sess.lastPaymentMethod ? ` · ${sess.lastPaymentMethod}` : ''}
                    </p>
                  ) : (
                    <p className="mt-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Ended: {formatDateTime(sess.endTimeMillis ?? sess.startTimeMillis)}
                      {sess.paidAmount > 0 && ` · Paid so far: ${formatCurrency(sess.paidAmount, prefix)}`}
                    </p>
                  )}
                </button>

                <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
                  {isPaid ? (
                    <button
                      type="button"
                      onClick={() => onShareWhatsApp(sess)}
                      className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600/12 hover:bg-emerald-600 hover:text-white text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-semibold transition-colors px-3"
                    >
                      <MessageCircle className="w-4 h-4" />
                      Share Receipt (WhatsApp)
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onReceivePayment(sess)}
                        className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors px-3"
                      >
                        <Banknote className="w-4 h-4" />
                        Receive
                      </button>
                      <button
                        type="button"
                        onClick={() => onShareWhatsApp(sess)}
                        className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-sm font-semibold transition-colors px-3"
                      >
                        <MessageCircle className="w-4 h-4" />
                        Remind
                      </button>
                    </>
                  )}
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => setDeletingSession(sess)}
                      aria-label={`Delete bill for ${sess.customerNameSnapshot}`}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingSession)}
        title="Delete Old Bill / Payment"
        description={`Delete "${deletingSession?.customerNameSnapshot ?? ''}" (${deletingSession ? formatCurrency(getSessionPayable(deletingSession), deletingSession.currencySnapshot || p) : ''}) and all its payment entries? Reports, Galla, and totals will update immediately.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deletingSession) void deleteSessionRecord(deletingSession.id);
          setDeletingSession(null);
        }}
        onCancel={() => setDeletingSession(null)}
      />
    </div>
  );
};
