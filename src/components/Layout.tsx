import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileText,
  Gamepad2,
  LayoutDashboard,
  Lock,
  Menu,
  Receipt,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import type { AppPage } from '../types';
import { formatCurrency } from '../utils/billing';
import { NotificationCenter } from './NotificationCenter';

interface NavEntry {
  id: AppPage | 'lock';
  label: string;
  icon: React.FC<{ className?: string }>;
  ownerOnly?: boolean;
}

const SIDEBAR_ITEMS: NavEntry[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'bookings', label: 'Bookings & Pre-Book', icon: CalendarCheck2 },
  { id: 'pending', label: 'Pending Payments', icon: Clock3 },
  { id: 'paid', label: 'Paid Bills', icon: CheckCircle2 },
  { id: 'sessions', label: 'All Sessions', icon: Gamepad2 },
  { id: 'galla', label: 'Daily Closing (Galla)', icon: Wallet },
  { id: 'visit-log', label: 'Visit Log', icon: ClipboardList },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'expenses', label: 'Expenses', icon: Receipt },
  { id: 'reports', label: 'Reports & Exports', icon: BarChart3 },
  { id: 'guide', label: 'User Guide', icon: BookOpen },
  { id: 'audit', label: 'Audit Log', icon: ShieldCheck, ownerOnly: true },
  { id: 'settings', label: 'Settings & Pricing', icon: Settings },
  { id: 'lock', label: 'Lock / Switch Account', icon: Lock },
];

const MOBILE_BOTTOM_TABS: Array<{ id: AppPage; label: string; icon: React.FC<{ className?: string }>; matches: AppPage[] }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, matches: ['dashboard', 'bookings'] },
  { id: 'sessions', label: 'Sessions', icon: Gamepad2, matches: ['sessions', 'pending', 'paid'] },
  { id: 'visit-log', label: 'Records', icon: FileText, matches: ['visit-log', 'customers', 'expenses', 'galla'] },
  { id: 'reports', label: 'Reports', icon: BarChart3, matches: ['reports'] },
  { id: 'settings', label: 'Settings', icon: Settings, matches: ['settings', 'guide', 'audit'] },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { data, currentUser, activePage, setActivePage, lockApp, pendingCount, pendingTotalPkr, paidCount } = useApp();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isOwner = currentUser?.role === 'owner';

  const visibleNavItems = SIDEBAR_ITEMS.filter((item) => !item.ownerOnly || isOwner);

  const navigate = (id: AppPage | 'lock') => {
    setDrawerOpen(false);
    if (id === 'lock') {
      lockApp();
      return;
    }
    setActivePage(id);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const renderBadge = (id: AppPage | 'lock') => {
    if (id === 'pending' && pendingCount > 0) {
      return (
        <span className="ml-auto text-[11px] font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
          {pendingCount} · {formatCurrency(pendingTotalPkr, data.settings.currencyPrefix)}
        </span>
      );
    }
    if (id === 'paid' && paidCount > 0) {
      return (
        <span className="ml-auto text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0">
          {paidCount}
        </span>
      );
    }
    return null;
  };

  const activeTitle = SIDEBAR_ITEMS.find((i) => i.id === activePage)?.label ?? 'Dashboard';

  const navListContent = (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200 dark:border-white/[0.08] shrink-0">
        <button
          type="button"
          onClick={() => navigate('dashboard')}
          className="flex items-center gap-2.5 text-left min-w-0"
        >
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0">
            <Gamepad2 className="w-4 h-4 text-white" />
          </div>
          <span className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-white truncate whitespace-nowrap">
            {data.settings.clubName}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close menu"
          className="lg:hidden min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activePage;
          const isLock = item.id === 'lock';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              className={`w-full min-h-[44px] flex items-center gap-3 px-3 rounded-xl text-sm font-medium transition-colors text-left ${
                isActive
                  ? 'bg-blue-600/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400'
                  : isLock
                    ? 'text-slate-600 dark:text-slate-400 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400 mt-3 border-t border-slate-200 dark:border-white/[0.06] pt-3 rounded-t-none'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.05]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {renderBadge(item.id)}
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-3.5 border-t border-slate-200 dark:border-white/[0.08] shrink-0">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
              {currentUser?.name ?? 'Owner'}
            </p>
            <p className="text-slate-500 dark:text-slate-400 capitalize">
              {currentUser?.role ?? 'owner'}
            </p>
          </div>
          <button
            type="button"
            onClick={lockApp}
            aria-label="Lock app"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-white/[0.06] hover:bg-red-500/15 hover:text-red-600 dark:hover:text-red-400 text-slate-600 dark:text-slate-300 transition-colors"
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F4F6FA] dark:bg-[#07090F] text-slate-900 dark:text-slate-100">
      {/* Desktop persistent sidebar rail */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 xl:w-72 lg:fixed lg:inset-y-0 lg:left-0 z-30 bg-white dark:bg-[#0A0E17] border-r border-slate-200 dark:border-white/[0.08]">
        {navListContent}
      </aside>

      {/* Mobile / Tablet slide-out sidebar drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 w-[82vw] max-w-[300px] h-full bg-white dark:bg-[#0A0E17] border-r border-slate-200 dark:border-white/[0.08] pt-safe pb-safe shadow-2xl">
            {navListContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64 xl:pl-72">
        {/* Compact sticky top header (mobile/tablet + desktop title & Lock) */}
        <header className="sticky top-0 z-20 pt-safe bg-[#F4F6FA]/92 dark:bg-[#07090F]/92 backdrop-blur-md border-b border-slate-200/80 dark:border-white/[0.06]">
          <div className="flex items-center justify-between gap-4 h-12 sm:h-14 px-3 sm:px-6 lg:px-8">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-white/[0.06]"
              >
                <Menu className="w-5 h-5" />
              </button>
              <span className="font-display font-semibold text-base text-slate-900 dark:text-white truncate whitespace-nowrap">
                {activeTitle}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <NotificationCenter />
              <button
                type="button"
                onClick={lockApp}
                className="min-h-[40px] sm:min-h-[44px] inline-flex items-center gap-1.5 px-3 sm:px-4 rounded-xl bg-slate-200/70 dark:bg-white/[0.07] hover:bg-red-500/15 hover:text-red-600 dark:hover:text-red-400 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Lock className="w-4 h-4 shrink-0" />
                <span>Lock</span>
              </button>
            </div>
          </div>
        </header>

        {/* Scrollable page body with bottom padding for mobile nav bar */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 pb-[calc(5.2rem+env(safe-area-inset-bottom,0px))] lg:pb-10">
          {children}
        </main>
      </div>

      {/* Compact mobile bottom navigation (<= 56px + safe-area) */}
      <nav
        aria-label="Bottom Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#0A0E17]/95 backdrop-blur-md border-t border-slate-200 dark:border-white/[0.08] pb-safe"
      >
        <div className="grid grid-cols-5 h-14">
          {MOBILE_BOTTOM_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.matches.includes(activePage);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigate(tab.id)}
                className={`relative flex flex-col items-center justify-center min-h-[44px] transition-colors ${
                  active
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {tab.id === 'sessions' && pendingCount > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-[10px] font-mono font-bold text-slate-950 flex items-center justify-center tabular-nums">
                      {pendingCount}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-medium mt-0.5 leading-none whitespace-nowrap">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
