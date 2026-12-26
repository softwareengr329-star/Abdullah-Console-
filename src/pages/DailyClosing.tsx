import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Share2, Wallet } from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import {
  formatCurrency,
  formatDateLabel,
  formatHours,
  shiftDateKey,
  toLocalDateKey,
  todayDateKey,
} from '../utils/billing';
import { buildDailyClosingMessage } from '../utils/whatsapp';

interface DailyClosingProps {
  onShareText: (title: string, text: string) => void;
}

export const DailyClosing: React.FC<DailyClosingProps> = ({ onShareText }) => {
  const { data, saveDailyClosing } = useApp();
  const [dateKey, setDateKey] = useState<string>(todayDateKey());
  const today = todayDateKey();
  const yesterday = shiftDateKey(today, -1);
  const p = data.settings.currencyPrefix;

  const savedRecord = useMemo(
    () => data.dailyClosings.find((d) => d.dateKey === dateKey) ?? null,
    [data.dailyClosings, dateKey]
  );

  const [actualInput, setActualInput] = useState<string>('');
  const [closingNotes, setClosingNotes] = useState<string>('');

  useEffect(() => {
    setActualInput(
      savedRecord && savedRecord.actualCashCounted !== null
        ? String(savedRecord.actualCashCounted)
        : ''
    );
    setClosingNotes(savedRecord?.notes ?? '');
  }, [savedRecord, dateKey]);

  const stats = useMemo(() => {
    const completed = data.sessions.filter(
      (s) => s.status === 'ended' && toLocalDateKey(s.endTimeMillis ?? s.startTimeMillis) === dateKey
    );
    const totalGamingSeconds = completed.reduce((sum, s) => sum + (s.billableSecondsFinal ?? 0), 0);

    const dayPayments = data.payments.filter((pay) => toLocalDateKey(pay.createdAtMillis) === dateKey);
    const cashReceived = dayPayments
      .filter((pay) => pay.method === 'Cash')
      .reduce((sum, pay) => sum + pay.amount, 0);
    const easypaisaReceived = dayPayments
      .filter((pay) => pay.method === 'Easypaisa')
      .reduce((sum, pay) => sum + pay.amount, 0);
    const jazzCashReceived = dayPayments
      .filter((pay) => pay.method === 'JazzCash')
      .reduce((sum, pay) => sum + pay.amount, 0);
    const otherReceived = dayPayments
      .filter((pay) => pay.method === 'Other')
      .reduce((sum, pay) => sum + pay.amount, 0);
    const totalReceived = cashReceived + easypaisaReceived + jazzCashReceived + otherReceived;

    const dayExpenses = data.expenses.filter((e) => e.dateKey === dateKey);
    const totalExpenses = dayExpenses.reduce((sum, e) => sum + e.amount, 0);
    const cashExpenses = dayExpenses
      .filter((e) => e.method === 'Cash')
      .reduce((sum, e) => sum + e.amount, 0);

    const expectedCashInGalla = cashReceived - cashExpenses;
    const netCashProfit = totalReceived - totalExpenses;

    return {
      completedSessions: completed.length,
      totalGamingSeconds,
      cashReceived,
      easypaisaReceived,
      jazzCashReceived,
      otherReceived,
      totalReceived,
      totalExpenses,
      cashExpenses,
      expectedCashInGalla,
      netCashProfit,
    };
  }, [data.sessions, data.payments, data.expenses, dateKey]);

  const parsedActual = actualInput.trim() === '' ? null : Math.round(Number(actualInput) || 0);
  const variance = parsedActual !== null ? parsedActual - stats.expectedCashInGalla : null;

  const handleActualChange = (val: string) => {
    setActualInput(val);
    const parsed = val.trim() === '' ? null : Math.round(Number(val) || 0);
    void saveDailyClosing(dateKey, parsed, closingNotes);
  };

  const handleNotesChange = (val: string) => {
    setClosingNotes(val);
    void saveDailyClosing(dateKey, parsedActual, val);
  };

  const handleShare = () => {
    const msg = buildDailyClosingMessage({
      clubName: data.settings.clubName,
      currencyPrefix: p,
      dateKey,
      ...stats,
      actualCashCounted: parsedActual,
    });
    onShareText(`Daily Closing — ${formatDateLabel(dateKey)}`, msg);
  };

  return (
    <div className="space-y-6">
      {/* Header & Date Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            Daily Closing (Galla)
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Cash drawer reconciliation and daily payment breakdown
          </p>
        </div>

        <button
          type="button"
          onClick={handleShare}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors whitespace-nowrap"
        >
          <Share2 className="w-4 h-4" />
          Share Closing Summary
        </button>
      </div>

      {/* Date switcher bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDateKey((k) => shiftDateKey(k, -1))}
            aria-label="Previous day"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.1]"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="px-2 text-sm sm:text-base font-semibold text-slate-900 dark:text-white whitespace-nowrap">
            {formatDateLabel(dateKey)}
          </span>
          <button
            type="button"
            onClick={() => setDateKey((k) => shiftDateKey(k, 1))}
            aria-label="Next day"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.1]"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDateKey(today)}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold transition-colors ${
              dateKey === today
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300'
            }`}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => setDateKey(yesterday)}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold transition-colors ${
              dateKey === yesterday
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300'
            }`}
          >
            Yesterday
          </button>
        </div>
      </div>

      {/* Highlighted Expected Cash in Galla & Net Cash Profit */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-gradient-to-br from-blue-600/15 via-violet-600/10 to-transparent dark:from-blue-600/20 dark:via-violet-600/12 border border-blue-500/30 p-6">
          <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300 text-xs font-semibold">
            <Wallet className="w-4 h-4" />
            Expected Cash in Galla (Cash Received − Cash Expenses)
          </div>
          <p className="mt-2 text-3xl sm:text-4xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
            {formatCurrency(stats.expectedCashInGalla, p)}
          </p>
          <p className="mt-2 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
            Cash In {formatCurrency(stats.cashReceived, p)} − Cash Out {formatCurrency(stats.cashExpenses, p)}
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-6">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Net Cash Profit (All Received − All Expenses)
          </p>
          <p
            className={`mt-2 text-3xl sm:text-4xl font-mono tabular-nums font-bold ${
              stats.netCashProfit >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatCurrency(stats.netCashProfit, p)}
          </p>
          <p className="mt-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Received {formatCurrency(stats.totalReceived, p)} − Expenses {formatCurrency(stats.totalExpenses, p)}
          </p>
        </div>
      </div>

      {/* Breakdown Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white mb-3">
            Day Summary
          </h2>
          <div className="divide-y divide-slate-200 dark:divide-white/[0.07] text-sm">
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Completed Sessions</span>
              <span className="font-mono tabular-nums font-semibold">{stats.completedSessions}</span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Gaming Hours</span>
              <span className="font-mono tabular-nums font-semibold text-violet-600 dark:text-violet-400">
                {formatHours(stats.totalGamingSeconds)}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Cash Received</span>
              <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                {formatCurrency(stats.cashReceived, p)}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Easypaisa</span>
              <span className="font-mono tabular-nums">{formatCurrency(stats.easypaisaReceived, p)}</span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">JazzCash</span>
              <span className="font-mono tabular-nums">{formatCurrency(stats.jazzCashReceived, p)}</span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Other</span>
              <span className="font-mono tabular-nums">{formatCurrency(stats.otherReceived, p)}</span>
            </div>
            <div className="py-2.5 flex justify-between font-semibold">
              <span>Total Received</span>
              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatCurrency(stats.totalReceived, p)}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">
                Expenses (Cash: {formatCurrency(stats.cashExpenses, p)})
              </span>
              <span className="font-mono tabular-nums text-red-600 dark:text-red-400 font-semibold">
                {formatCurrency(stats.totalExpenses, p)}
              </span>
            </div>
          </div>
        </div>

        {/* Actual Cash Counted Reconciliation */}
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-4">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
            Actual Cash Counted
          </h2>
          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Enter cash counted in drawer ({p})
            </label>
            <input
              type="number"
              inputMode="numeric"
              value={actualInput}
              onChange={(e) => handleActualChange(e.target.value)}
              placeholder={String(stats.expectedCashInGalla)}
              className="w-full min-h-[50px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-4 text-xl font-mono tabular-nums font-bold"
            />
          </div>

          {variance !== null && (
            <div
              className={`rounded-xl px-4 py-3 text-sm font-semibold font-mono tabular-nums ${
                variance === 0
                  ? 'bg-emerald-500/12 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                  : variance > 0
                    ? 'bg-amber-500/12 border border-amber-500/25 text-amber-700 dark:text-amber-300'
                    : 'bg-red-500/12 border border-red-500/25 text-red-700 dark:text-red-300'
              }`}
            >
              {variance === 0
                ? 'Status: Matched'
                : variance > 0
                  ? `Status: Extra (+${formatCurrency(variance, p)})`
                  : `Status: Short (${formatCurrency(variance, p)})`}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              Closing Notes (Optional)
            </label>
            <textarea
              rows={3}
              value={closingNotes}
              onChange={(e) => handleNotesChange(e.target.value)}
              placeholder="Handover note, coins left in drawer..."
              className="w-full rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 p-3 text-sm"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
