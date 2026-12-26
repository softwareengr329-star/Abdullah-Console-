import React, { useMemo, useState } from 'react';
import { Search, ShieldCheck } from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import type { AuditLogEntry } from '../types';
import { formatDateTime } from '../utils/billing';

export const AuditLogPage: React.FC = () => {
  const { data, currentUser } = useApp();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | AuditLogEntry['entityType']>('all');

  const isOwner = currentUser?.role === 'owner';

  const entries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.auditLogs
      .filter((a) => (typeFilter === 'all' ? true : a.entityType === typeFilter))
      .filter((a) => {
        if (!q) return true;
        return (
          a.action.toLowerCase().includes(q) ||
          a.details.toLowerCase().includes(q) ||
          a.userName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.timestampMillis - a.timestampMillis);
  }, [data.auditLogs, search, typeFilter]);

  if (!isOwner) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-8 text-center">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Audit Log is restricted to Owner accounts.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-violet-600/15 flex items-center justify-center shrink-0">
          <ShieldCheck className="w-5 h-5 text-violet-600 dark:text-violet-400" />
        </div>
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            Audit Log
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Chronological history of sessions, payments, corrections, edits, and settings changes
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
        <div className="sm:col-span-8 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search actions, details, or user..."
            className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] pl-10 pr-3 text-sm"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'all' | AuditLogEntry['entityType'])}
          className="sm:col-span-4 min-h-[44px] rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] px-3 text-sm"
        >
          <option value="all">All Events</option>
          <option value="session">Sessions</option>
          <option value="payment">Payments & Corrections</option>
          <option value="customer">Customers</option>
          <option value="expense">Expenses</option>
          <option value="queue">Waiting List</option>
          <option value="settings">Settings</option>
          <option value="security">Security</option>
          <option value="backup">Backup & Restore</option>
        </select>
      </div>

      <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] overflow-hidden">
        {entries.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No matching audit entries found.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
            {entries.map((entry) => (
              <div key={entry.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {entry.action}
                    <span className="mx-1.5 text-slate-400 font-normal" aria-hidden="true">·</span>
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400 capitalize">
                      {entry.entityType}
                    </span>
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
                    {entry.details}
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <p>{formatDateTime(entry.timestampMillis)}</p>
                  <p className="mt-0.5">
                    {entry.userName} ({entry.userRole})
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
