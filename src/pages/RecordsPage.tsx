import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useApp } from '../hooks/useAppState';
import type { Customer, ExpenseCategory, PaymentMethod } from '../types';
import {
  formatCurrency,
  formatDateTime,
  formatDurationShort,
  formatHours,
  formatTimeOnly,
  getSessionPayable,
  getSessionRemaining,
  shiftDateKey,
  toLocalDateKey,
  todayDateKey,
} from '../utils/billing';

type RecordsTab = 'visit-log' | 'customers' | 'expenses';

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Electricity',
  'Internet',
  'Rent',
  'Console Repair',
  'Controller Repair',
  'Maintenance',
  'Accessories',
  'Other',
];

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Easypaisa', 'JazzCash', 'Other'];

interface RecordsPageProps {
  initialTab: RecordsTab;
  onOpenSessionDetail: (sessionId: string) => void;
}

export const RecordsPage: React.FC<RecordsPageProps> = ({ initialTab, onOpenSessionDetail }) => {
  const { data, setActivePage, addExpense, deleteExpense, updateCustomer, deleteCustomer } = useApp();
  const p = data.settings.currencyPrefix;
  const today = todayDateKey();

  /* -------------------- VISIT LOG STATE -------------------- */
  const [visitSearch, setVisitSearch] = useState('');
  const [visitDatePreset, setVisitDatePreset] = useState<'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom'>('today');
  const [visitFrom, setVisitFrom] = useState(shiftDateKey(today, -7));
  const [visitTo, setVisitTo] = useState(today);

  /* -------------------- CUSTOMERS STATE -------------------- */
  const [custSearch, setCustSearch] = useState('');
  const [historyCustomer, setHistoryCustomer] = useState<Customer | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [deletingCustomer, setDeletingCustomer] = useState<Customer | null>(null);

  /* -------------------- EXPENSES STATE -------------------- */
  const [expDate, setExpDate] = useState(today);
  const [expCat, setExpCat] = useState<ExpenseCategory>('Electricity');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState<PaymentMethod>('Cash');
  const [expDesc, setExpDesc] = useState('');
  const [deletingExpenseId, setDeletingExpenseId] = useState<string | null>(null);

  /* -------------------- VISIT LOG DATA -------------------- */
  const visitRows = useMemo(() => {
    const q = visitSearch.trim().toLowerCase();
    const yesterday = shiftDateKey(today, -1);
    const weekAgo = shiftDateKey(today, -6);
    const monthStart = `${today.slice(0, 7)}-01`;

    return data.sessions
      .filter((s) => s.status === 'ended')
      .filter((s) => {
        const dk = toLocalDateKey(s.startTimeMillis);
        if (visitDatePreset === 'today') return dk === today;
        if (visitDatePreset === 'yesterday') return dk === yesterday;
        if (visitDatePreset === 'week') return dk >= weekAgo && dk <= today;
        if (visitDatePreset === 'month') return dk >= monthStart && dk <= today;
        if (visitDatePreset === 'custom') return dk >= visitFrom && dk <= visitTo;
        return true;
      })
      .filter((s) => {
        if (!q) return true;
        return (
          s.customerNameSnapshot.toLowerCase().includes(q) ||
          s.stationNameSnapshot.toLowerCase().includes(q) ||
          s.customerPhoneSnapshot.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.startTimeMillis - a.startTimeMillis);
  }, [data.sessions, visitSearch, visitDatePreset, visitFrom, visitTo, today]);

  /* -------------------- CUSTOMERS DATA -------------------- */
  const customerStats = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    return data.customers
      .filter((c) => {
        if (!q) return true;
        return c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q);
      })
      .map((c) => {
        const sessions = data.sessions.filter(
          (s) => s.customerId === c.id && s.status === 'ended'
        );
        const totalVisits = sessions.length;
        const totalSeconds = sessions.reduce((sum, s) => sum + (s.billableSecondsFinal ?? 0), 0);
        const totalPaid = sessions.reduce((sum, s) => sum + s.paidAmount, 0);
        const pendingBalance = sessions.reduce((sum, s) => sum + getSessionRemaining(s), 0);
        const lastVisit = sessions.reduce(
          (max, s) => Math.max(max, s.endTimeMillis ?? s.startTimeMillis),
          0
        );
        return { customer: c, sessions, totalVisits, totalSeconds, totalPaid, pendingBalance, lastVisit };
      })
      .sort((a, b) => b.lastVisit - a.lastVisit);
  }, [data.customers, data.sessions, custSearch]);

  const handleSaveCustomerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    await updateCustomer(editingCustomer.id, {
      name: editName,
      phone: editPhone,
      notes: editNotes,
    });
    setEditingCustomer(null);
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Math.round(Number(expAmount) || 0);
    if (amt <= 0) return;
    await addExpense({
      dateKey: expDate,
      category: expCat,
      description: expDesc,
      amount: amt,
      method: expMethod,
    });
    setExpAmount('');
    setExpDesc('');
  };

  const totalExpensesShown = useMemo(
    () => data.expenses.reduce((sum, e) => sum + e.amount, 0),
    [data.expenses]
  );

  return (
    <div className="space-y-5">
      {/* Tab switcher */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08]">
        {([
          ['visit-log', 'Visit Log'],
          ['customers', 'Customers'],
          ['expenses', 'Expenses'],
        ] as Array<[RecordsTab, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActivePage(id)}
            className={`min-h-[42px] px-4 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
              initialTab === id
                ? 'bg-white dark:bg-[#192236] text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* -------------------- VISIT LOG -------------------- */}
      {initialTab === 'visit-log' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={visitSearch}
                onChange={(e) => setVisitSearch(e.target.value)}
                placeholder="Search visits by customer or console..."
                className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] pl-10 pr-3 text-sm"
              />
            </div>
            <div className="sm:col-span-7 flex flex-wrap gap-1.5 items-center">
              {([
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['week', 'This Week'],
                ['month', 'This Month'],
                ['all', 'All'],
                ['custom', 'Custom'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setVisitDatePreset(key)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                    visitDatePreset === key
                      ? 'bg-blue-600 text-white'
                      : 'bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {visitDatePreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="date"
                value={visitFrom}
                onChange={(e) => setVisitFrom(e.target.value)}
                className="min-h-[42px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono"
              />
              <span className="text-xs text-slate-500">to</span>
              <input
                type="date"
                value={visitTo}
                onChange={(e) => setVisitTo(e.target.value)}
                className="min-h-[42px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono"
              />
            </div>
          )}

          <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
            {visitRows.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No visit records for this date range.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/[0.08] text-xs text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">Customer</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">In / Out</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">Console</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">Billable / Paused</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap text-right">Bill</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06]">
                    {visitRows.map((s) => {
                      const payable = getSessionPayable(s);
                      const rem = getSessionRemaining(s);
                      return (
                        <tr
                          key={s.id}
                          onClick={() => onOpenSessionDetail(s.id)}
                          className="cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors"
                        >
                          <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {s.customerNameSnapshot}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatDateTime(s.startTimeMillis)}
                            <br />
                            <span className="text-slate-400">
                              Out: {s.endTimeMillis ? formatTimeOnly(s.endTimeMillis) : '-'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            {s.stationNameSnapshot} · {s.playerType} · {s.packageMinutes}m
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-xs whitespace-nowrap">
                            {formatDurationShort(s.billableSecondsFinal ?? 0)}
                            <span className="text-slate-400">
                              {' '}
                              / {formatDurationShort(s.pausedSecondsFinal ?? 0)} paused
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums font-semibold text-right whitespace-nowrap">
                            {formatCurrency(payable, s.currencySnapshot || p)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap text-xs">
                            {rem === 0 ? (
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                Paid · {s.lastPaymentMethod ?? 'Cash'}
                              </span>
                            ) : (
                              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                Pending {formatCurrency(rem, s.currencySnapshot || p)}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* -------------------- CUSTOMERS -------------------- */}
      {initialTab === 'customers' && (
        <div className="space-y-4">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={custSearch}
              onChange={(e) => setCustSearch(e.target.value)}
              placeholder="Search customers by name or phone..."
              className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] pl-10 pr-3 text-sm"
            />
          </div>

          {customerStats.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Customers are saved automatically when you start a session.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {customerStats.map((row) => (
                <div
                  key={row.customer.id}
                  className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 flex flex-col justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => setHistoryCustomer(row.customer)}
                    className="text-left w-full"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-display font-bold text-slate-900 dark:text-white truncate">
                          {row.customer.name}
                        </h3>
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          {row.customer.phone || 'No phone saved'}
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          Last: {row.lastVisit ? formatDateTime(row.lastVisit) : 'No visits yet'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums font-bold text-sm text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(row.totalPaid, p)}
                        </p>
                        {row.pendingBalance > 0 && (
                          <p className="font-mono tabular-nums text-xs font-semibold text-amber-600 dark:text-amber-400">
                            Due {formatCurrency(row.pendingBalance, p)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span>{row.totalVisits} visits</span>
                      <span>{formatHours(row.totalSeconds)}</span>
                    </div>
                  </button>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCustomer(row.customer);
                        setEditName(row.customer.name);
                        setEditPhone(row.customer.phone);
                        setEditNotes(row.customer.notes);
                      }}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-xs font-medium"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingCustomer(row.customer)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 text-xs font-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* -------------------- EXPENSES -------------------- */}
      {initialTab === 'expenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form
            onSubmit={handleAddExpense}
            className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-3.5"
          >
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              Add Expense
            </h2>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Date
              </label>
              <input
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Category
              </label>
              <select
                value={expCat}
                onChange={(e) => setExpCat(e.target.value as ExpenseCategory)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Amount ({p})
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="0"
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Paid From
                </label>
                <select
                  value={expMethod}
                  onChange={(e) => setExpMethod(e.target.value as PaymentMethod)}
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Description (Optional)
              </label>
              <input
                type="text"
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder="Bill or repair note"
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              Save Expense
            </button>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Cash expenses deduct from Expected Cash in Galla and Net Cash Profit.
            </p>
          </form>

          <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
                Recorded Expenses
              </h2>
              <span className="font-mono tabular-nums text-sm font-bold text-red-600 dark:text-red-400">
                Total: {formatCurrency(totalExpensesShown, p)}
              </span>
            </div>

            {data.expenses.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No expenses recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
                {data.expenses.map((e) => (
                  <div key={e.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-sm text-slate-900 dark:text-white">
                        {e.category}
                        {e.description ? ` — ${e.description}` : ''}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        {e.dateKey} · {e.method} · {e.recordedByUserName}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono tabular-nums font-bold text-sm text-red-600 dark:text-red-400">
                        {formatCurrency(e.amount, p)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDeletingExpenseId(e.id)}
                        aria-label="Delete expense"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Customer Visit History Modal */}
      {historyCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setHistoryCustomer(null)}
        >
          <div
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white">
                  {historyCustomer.name} — Visit History
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {historyCustomer.phone || 'No phone'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryCustomer(null)}
                aria-label="Close"
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-white/[0.06]">
              {data.sessions
                .filter((s) => s.customerId === historyCustomer.id && s.status === 'ended')
                .sort((a, b) => b.startTimeMillis - a.startTimeMillis)
                .map((s) => {
                  const payable = getSessionPayable(s);
                  const rem = getSessionRemaining(s);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setHistoryCustomer(null);
                        onOpenSessionDetail(s.id);
                      }}
                      className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] px-2 -mx-2 rounded-xl"
                    >
                      <div>
                        <p className="text-sm font-medium text-slate-900 dark:text-white">
                          {s.stationNameSnapshot} · {s.playerType} · {formatDurationShort(s.billableSecondsFinal ?? 0)}
                        </p>
                        <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {formatDateTime(s.startTimeMillis)}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums font-semibold text-sm">
                          {formatCurrency(payable, s.currencySnapshot || p)}
                        </p>
                        <p
                          className={`text-xs font-medium ${
                            rem === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {rem === 0 ? 'Paid' : `Due ${formatCurrency(rem, s.currencySnapshot || p)}`}
                        </p>
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Edit Customer Modal */}
      {editingCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
          onClick={() => setEditingCustomer(null)}
        >
          <form
            onSubmit={handleSaveCustomerEdit}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              Edit Customer
            </h3>
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Name"
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
            />
            <input
              type="tel"
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              placeholder="Phone"
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono"
            />
            <textarea
              rows={2}
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder="Notes"
              className="w-full rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 p-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingCustomer)}
        title="Delete Customer"
        description={`Remove "${deletingCustomer?.name ?? ''}" from the customer directory? Past session bills remain safely recorded.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deletingCustomer) void deleteCustomer(deletingCustomer.id);
          setDeletingCustomer(null);
        }}
        onCancel={() => setDeletingCustomer(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingExpenseId)}
        title="Delete Expense"
        description="Remove this expense record? Daily Closing and Profit totals will update immediately."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deletingExpenseId) void deleteExpense(deletingExpenseId);
          setDeletingExpenseId(null);
        }}
        onCancel={() => setDeletingExpenseId(null)}
      />
    </div>
  );
};
