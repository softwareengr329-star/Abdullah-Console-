import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Flame, Trophy } from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import {
  formatCurrency,
  formatDateLabel,
  formatHourAMPM,
  formatHours,
  getSessionPayable,
  getSessionRemaining,
  shiftDateKey,
  toLocalDateKey,
  todayDateKey,
} from '../utils/billing';
import {
  exportReportCSV,
  exportReportExcel,
  exportReportPDF,
  type ExportResult,
} from '../utils/exports';

type ReportPeriod = 'daily' | 'weekly' | 'monthly' | 'custom';

interface ReportsPageProps {
  onExportComplete: (result: ExportResult) => void;
}

const METHOD_COLORS: Record<string, string> = {
  Cash: '#10B981',
  Easypaisa: '#3B82F6',
  JazzCash: '#8B5CF6',
  Other: '#F59E0B',
};

export const ReportsPage: React.FC<ReportsPageProps> = ({ onExportComplete }) => {
  const { data } = useApp();
  const today = todayDateKey();
  const p = data.settings.currencyPrefix;
  const isDark = data.settings.theme === 'dark';

  const [period, setPeriod] = useState<ReportPeriod>('weekly');
  const [customFrom, setCustomFrom] = useState(shiftDateKey(today, -6));
  const [customTo, setCustomTo] = useState(today);

  const range = useMemo(() => {
    if (period === 'daily') return { from: today, to: today, label: `Daily (${formatDateLabel(today)})` };
    if (period === 'weekly') {
      const from = shiftDateKey(today, -6);
      return { from, to: today, label: `Last 7 Days (${from} to ${today})` };
    }
    if (period === 'monthly') {
      const from = `${today.slice(0, 7)}-01`;
      return { from, to: today, label: `This Month (${from} to ${today})` };
    }
    return {
      from: customFrom <= customTo ? customFrom : customTo,
      to: customFrom <= customTo ? customTo : customFrom,
      label: `Custom (${customFrom} to ${customTo})`,
    };
  }, [period, today, customFrom, customTo]);

  const metrics = useMemo(() => {
    const sessions = data.sessions.filter((s) => {
      if (s.status !== 'ended') return false;
      const dk = toLocalDateKey(s.endTimeMillis ?? s.startTimeMillis);
      return dk >= range.from && dk <= range.to;
    });

    const payments = data.payments.filter((pay) => {
      const dk = toLocalDateKey(pay.createdAtMillis);
      return dk >= range.from && dk <= range.to;
    });

    const expenses = data.expenses.filter((e) => e.dateKey >= range.from && e.dateKey <= range.to);

    const totalBilled = sessions.reduce((sum, s) => sum + getSessionPayable(s), 0);
    const totalReceived = Math.max(0, payments.reduce((sum, pay) => sum + pay.amount, 0));
    const totalOutstanding = sessions.reduce((sum, s) => sum + getSessionRemaining(s), 0);
    const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
    const netProfit = totalReceived - totalExpenses;
    const totalGamingSeconds = sessions.reduce((sum, s) => sum + (s.billableSecondsFinal ?? 0), 0);

    // Received vs Expenses buckets
    const bucketMap = new Map<string, { label: string; received: number; expenses: number }>();
    if (period === 'daily') {
      for (let h = 0; h < 24; h += 3) {
        const key = String(h).padStart(2, '0');
        bucketMap.set(key, { label: formatHourAMPM(h).replace(':00 ', ''), received: 0, expenses: 0 });
      }
      for (const pay of payments) {
        const h = Math.floor(new Date(pay.createdAtMillis).getHours() / 3) * 3;
        const key = String(h).padStart(2, '0');
        const b = bucketMap.get(key);
        if (b) b.received += pay.amount;
      }
      for (const exp of expenses) {
        const h = Math.floor(new Date(exp.createdAtMillis).getHours() / 3) * 3;
        const key = String(h).padStart(2, '0');
        const b = bucketMap.get(key);
        if (b) b.expenses += exp.amount;
      }
    } else {
      let cursor = range.from;
      let safety = 0;
      while (cursor <= range.to && safety < 62) {
        const short = cursor.slice(5);
        bucketMap.set(cursor, { label: short, received: 0, expenses: 0 });
        cursor = shiftDateKey(cursor, 1);
        safety += 1;
      }
      for (const pay of payments) {
        const dk = toLocalDateKey(pay.createdAtMillis);
        const b = bucketMap.get(dk);
        if (b) b.received += pay.amount;
      }
      for (const exp of expenses) {
        const b = bucketMap.get(exp.dateKey);
        if (b) b.expenses += exp.amount;
      }
    }
    const receivedVsExpenses = Array.from(bucketMap.values()).map((b) => ({
      ...b,
      received: Math.max(0, b.received),
    }));

    // Console usage & revenue
    const consoleData = data.stations.map((st) => {
      const stSessions = sessions.filter((s) => s.stationId === st.id);
      const revenue = stSessions.reduce((sum, s) => sum + getSessionPayable(s), 0);
      const hours = stSessions.reduce((sum, s) => sum + (s.billableSecondsFinal ?? 0), 0) / 3600;
      return {
        name: st.name,
        revenue,
        hours: Number(hours.toFixed(1)),
        sessions: stSessions.length,
      };
    });

    // Payment method donut
    const methodTotals: Record<string, number> = { Cash: 0, Easypaisa: 0, JazzCash: 0, Other: 0 };
    for (const pay of payments) {
      methodTotals[pay.method] = (methodTotals[pay.method] ?? 0) + pay.amount;
    }
    const methodData = Object.entries(methodTotals)
      .filter(([, val]) => val > 0)
      .map(([name, value]) => ({ name, value }));

    // Top 5 customers by paid amount & visits
    const custMap = new Map<string, { name: string; paid: number; visits: number; hours: number }>();
    for (const s of sessions) {
      const existing = custMap.get(s.customerId) ?? {
        name: s.customerNameSnapshot,
        paid: 0,
        visits: 0,
        hours: 0,
      };
      existing.paid += s.paidAmount;
      existing.visits += 1;
      existing.hours += (s.billableSecondsFinal ?? 0) / 3600;
      custMap.set(s.customerId, existing);
    }
    const topCustomers = Array.from(custMap.values())
      .sort((a, b) => b.paid - a.paid || b.visits - a.visits)
      .slice(0, 5);

    // Peak hours
    const hourCounts = new Array<number>(24).fill(0);
    for (const s of sessions) {
      hourCounts[new Date(s.startTimeMillis).getHours()] += 1;
    }
    const peakList = hourCounts
      .map((count, hour) => ({ hour, label: formatHourAMPM(hour), count }))
      .filter((x) => x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    const rushHourCount = peakList[0]?.count ?? 0;

    return {
      sessions,
      payments,
      expenses,
      totalBilled,
      totalReceived,
      totalOutstanding,
      totalExpenses,
      netProfit,
      totalGamingSeconds,
      receivedVsExpenses,
      consoleData,
      methodData,
      topCustomers,
      peakList,
      rushHourCount,
    };
  }, [data.sessions, data.payments, data.expenses, data.stations, range, period]);

  const exportBundle = () => ({
    settings: data.settings,
    periodLabel: range.label,
    totalBilled: metrics.totalBilled,
    totalReceived: metrics.totalReceived,
    totalOutstanding: metrics.totalOutstanding,
    totalExpenses: metrics.totalExpenses,
    netProfit: metrics.netProfit,
    totalGamingSeconds: metrics.totalGamingSeconds,
    sessions: metrics.sessions,
    payments: metrics.payments,
    expenses: metrics.expenses,
  });

  const handlePDF = () => onExportComplete(exportReportPDF(exportBundle()));
  const handleExcel = () => onExportComplete(exportReportExcel(exportBundle()));
  const handleCSV = () => onExportComplete(exportReportCSV(exportBundle()));

  const axisColor = isDark ? '#94A3B8' : '#475569';
  const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)';
  const tooltipStyle = {
    backgroundColor: isDark ? '#0E131F' : '#FFFFFF',
    border: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'}`,
    borderRadius: '12px',
    color: isDark ? '#F1F5F9' : '#0F172A',
    fontSize: '12px',
  };

  return (
    <div className="space-y-6">
      {/* Header & Exports */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            Reports & Exports
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{range.label}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePDF}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-red-600/15 hover:bg-red-600 hover:text-white text-red-700 dark:text-red-300 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            PDF
          </button>
          <button
            type="button"
            onClick={handleExcel}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-emerald-600/15 hover:bg-emerald-600 hover:text-white text-emerald-700 dark:text-emerald-300 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Excel
          </button>
          <button
            type="button"
            onClick={handleCSV}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-blue-600/15 hover:bg-blue-600 hover:text-white text-blue-700 dark:text-blue-300 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            CSV
          </button>
        </div>
      </div>

      {/* Period switcher */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08]">
          {(['daily', 'weekly', 'monthly', 'custom'] as ReportPeriod[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold capitalize transition-colors ${
                period === key
                  ? 'bg-white dark:bg-[#192236] text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {key}
            </button>
          ))}
        </div>

        {period === 'custom' && (
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="min-h-[40px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/10 px-3 text-xs font-mono"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="min-h-[40px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/10 px-3 text-xs font-mono"
            />
          </div>
        )}
      </div>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Billed', val: formatCurrency(metrics.totalBilled, p), cls: 'text-slate-900 dark:text-white' },
          { label: 'Received', val: formatCurrency(metrics.totalReceived, p), cls: 'text-emerald-600 dark:text-emerald-400' },
          { label: 'Outstanding', val: formatCurrency(metrics.totalOutstanding, p), cls: 'text-amber-600 dark:text-amber-400' },
          { label: 'Expenses', val: formatCurrency(metrics.totalExpenses, p), cls: 'text-red-600 dark:text-red-400' },
          {
            label: 'Net Cash Profit',
            val: formatCurrency(metrics.netProfit, p),
            cls: metrics.netProfit >= 0 ? 'text-blue-600 dark:text-blue-400' : 'text-red-600 dark:text-red-400',
          },
          { label: 'Gaming Hours', val: formatHours(metrics.totalGamingSeconds), cls: 'text-violet-600 dark:text-violet-400' },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-4"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
            <p className={`mt-1.5 text-lg font-mono tabular-nums font-bold ${item.cls}`}>{item.val}</p>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white mb-4">
            Received vs Expenses
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.receivedVsExpenses}>
                <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="received" name="Received" fill="#10B981" radius={[6, 6, 0, 0]} />
                <Bar dataKey="expenses" name="Expenses" fill="#EF4444" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white mb-4">
            Payment Methods
          </h2>
          {metrics.methodData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500">
              No payments in this period.
            </div>
          ) : (
            <>
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={metrics.methodData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={3}
                    >
                      {metrics.methodData.map((entry) => (
                        <Cell key={entry.name} fill={METHOD_COLORS[entry.name] ?? '#64748B'} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={tooltipStyle} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 space-y-1.5 text-xs">
                {metrics.methodData.map((m) => (
                  <div key={m.name} className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                      <span
                        className="w-2.5 h-2.5 rounded-full inline-block"
                        style={{ backgroundColor: METHOD_COLORS[m.name] ?? '#64748B' }}
                      />
                      {m.name}
                    </span>
                    <span className="font-mono tabular-nums font-semibold">
                      {formatCurrency(m.value, p)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Console Usage, Top Customers, Peak Hours */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white mb-4">
            Console Revenue & Hours
          </h2>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.consoleData} layout="vertical">
                <CartesianGrid stroke={gridColor} strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={68} tick={{ fill: axisColor, fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="revenue" name={`Revenue (${p})`} fill="#3B82F6" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 divide-y divide-slate-200 dark:divide-white/[0.06] text-xs">
            {metrics.consoleData.map((c) => (
              <div key={c.name} className="py-2 flex justify-between font-mono tabular-nums">
                <span className="font-semibold text-slate-800 dark:text-slate-200">{c.name}</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {c.sessions} sessions · {c.hours}h · {formatCurrency(c.revenue, p)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Top 5 Customers */}
        <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <div className="flex items-center gap-2 mb-3">
            <Trophy className="w-4 h-4 text-amber-500" />
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              Top Customers
            </h2>
          </div>
          {metrics.topCustomers.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No customer data yet.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
              {metrics.topCustomers.map((c, idx) => (
                <div key={`${c.name}-${idx}`} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white truncate">
                      {idx + 1}. {c.name}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {c.visits} visits · {c.hours.toFixed(1)}h
                    </p>
                  </div>
                  <span className="font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                    {formatCurrency(c.paid, p)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Peak Hours */}
        <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
          <div className="flex items-center gap-2 mb-3">
            <Flame className="w-4 h-4 text-red-500" />
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              Peak Hours
            </h2>
          </div>
          {metrics.peakList.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No session timestamps yet.</p>
          ) : (
            <div className="space-y-2.5">
              {metrics.peakList.map((item) => {
                const isRush = item.count === metrics.rushHourCount && item.count > 0;
                const pct = Math.max(12, Math.round((item.count / Math.max(1, metrics.rushHourCount)) * 100));
                return (
                  <div key={item.hour}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                        {item.label}
                        {isRush && (
                          <span className="ml-2 text-red-500 dark:text-red-400 font-sans font-semibold">
                            Rush Hour
                          </span>
                        )}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {item.count} {item.count === 1 ? 'session' : 'sessions'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isRush ? 'bg-red-500' : 'bg-violet-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
