import React, { useRef, useState } from 'react';
import {
  Bell,
  Download,
  KeyRound,
  Moon,
  Plus,
  Sun,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PWAInstallButton } from '../components/PWAInstallButton';
import type { RestoreValidationResult } from '../db/indexedDb';
import { useApp } from '../hooks/useAppState';
import type { AutoLockOption, UserRole } from '../types';
import { formatDateTime } from '../utils/billing';
import {
  getNotificationPermission,
  isNotificationSupported,
  requestNotificationPermission,
} from '../utils/notifications';

const AUTO_LOCK_OPTIONS: Array<{ value: AutoLockOption; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'immediate', label: 'Immediate' },
  { value: '1m', label: '1 min' },
  { value: '2m', label: '2 min' },
  { value: '5m', label: '5 min' },
];

export const SettingsPage: React.FC = () => {
  const {
    data,
    currentUser,
    updateStationName,
    updatePricing,
    updateClubSettings,
    changeUserPin,
    addStaffAccount,
    removeUserAccount,
    exportBackupJson,
    inspectBackupJson,
    applyBackupRestore,
    showToast,
  } = useApp();

  const isOwner = currentUser?.role === 'owner';

  const [clubName, setClubName] = useState(data.settings.clubName);
  const [currencyPrefix, setCurrencyPrefix] = useState(data.settings.currencyPrefix);

  const [st1Name, setSt1Name] = useState(data.stations[0]?.name ?? 'PS5 01');
  const [st2Name, setSt2Name] = useState(data.stations[1]?.name ?? 'PS5 02');

  const [single30, setSingle30] = useState(String(data.settings.pricing.single30));
  const [single60, setSingle60] = useState(String(data.settings.pricing.single60));
  const [double30, setDouble30] = useState(String(data.settings.pricing.double30));
  const [double60, setDouble60] = useState(String(data.settings.pricing.double60));

  const [pinTargetId, setPinTargetId] = useState(currentUser?.id ?? data.users[0]?.id ?? '');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('staff');
  const [staffPin, setStaffPin] = useState('');

  const [removingUserId, setRemovingUserId] = useState<string | null>(null);
  const [pendingRestore, setPendingRestore] = useState<RestoreValidationResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateClubSettings({
      clubName: clubName.trim() || 'Abdullah Console',
      currencyPrefix: currencyPrefix.trim() || 'Rs.',
    });
    if (st1Name.trim() && st1Name.trim() !== data.stations[0]?.name) {
      await updateStationName('station-1', st1Name.trim());
    }
    if (st2Name.trim() && st2Name.trim() !== data.stations[1]?.name) {
      await updateStationName('station-2', st2Name.trim());
    }
    showToast('Club settings saved.', 'success');
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    await updatePricing({
      single30: Number(single30) || 100,
      single60: Number(single60) || 200,
      double30: Number(double30) || 250,
      double60: Number(double60) || 400,
    });
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(newPin)) {
      showToast('PIN must be exactly 4 digits.', 'error');
      return;
    }
    if (newPin !== confirmPin) {
      showToast('PIN entries do not match.', 'error');
      return;
    }
    await changeUserPin(pinTargetId, newPin);
    setNewPin('');
    setConfirmPin('');
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    const created = await addStaffAccount(staffName, staffRole, staffPin);
    if (created) {
      setStaffName('');
      setStaffPin('');
      setStaffRole('staff');
    }
  };

  const handleToggleNotifications = async () => {
    if (!isNotificationSupported()) {
      showToast('Browser notifications are not supported on this device.', 'info');
      return;
    }
    if (data.settings.notificationsEnabled) {
      await updateClubSettings({ notificationsEnabled: false });
      showToast('Timer alerts disabled.', 'info');
      return;
    }
    const perm = getNotificationPermission();
    if (perm === 'granted') {
      await updateClubSettings({ notificationsEnabled: true });
      showToast('Timer alerts enabled.', 'success');
      return;
    }
    const result = await requestNotificationPermission();
    if (result === 'granted') {
      await updateClubSettings({ notificationsEnabled: true });
      showToast('Timer alerts enabled.', 'success');
    } else {
      showToast('Notification permission was not granted.', 'error');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const validation = inspectBackupJson(text);
      if (!validation.valid) {
        showToast(validation.error ?? 'Invalid backup file.', 'error');
      } else {
        setPendingRestore(validation);
      }
    } catch {
      showToast('Failed to read backup file.', 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            Settings & Pricing
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Configure stations, rates, theme, security, accounts, and backups
          </p>
        </div>
        <PWAInstallButton variant="primary" />
      </div>

      {/* Appearance & Auto-Lock */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-4">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
            Appearance & Alerts
          </h2>

          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">Theme</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Obsidian Dark or Crisp Light mode
              </p>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-[#07090F]">
              <button
                type="button"
                onClick={() => updateClubSettings({ theme: 'dark' })}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  data.settings.theme === 'dark'
                    ? 'bg-[#192236] text-blue-400'
                    : 'text-slate-600'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                Dark
              </button>
              <button
                type="button"
                onClick={() => updateClubSettings({ theme: 'light' })}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  data.settings.theme === 'light'
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-400'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                Light
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                Target Time Alerts
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Notify when a session reaches its target duration
              </p>
            </div>
            <button
              type="button"
              onClick={handleToggleNotifications}
              className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                data.settings.notificationsEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              {data.settings.notificationsEnabled ? 'Enabled' : 'Enable'}
            </button>
          </div>
        </section>

        <section className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-4">
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
            Auto-Lock on Background
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Automatically lock the app when minimized or switched to another app.
          </p>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {AUTO_LOCK_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateClubSettings({ autoLock: opt.value })}
                className={`min-h-[44px] rounded-xl text-xs font-semibold transition-colors ${
                  data.settings.autoLock === opt.value
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-[#07090F] text-slate-700 dark:text-slate-300 border border-transparent dark:border-white/[0.08]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Club & Stations + Pricing */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={handleSaveGeneral}
          className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-3.5"
        >
          <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
            Club & Console Names
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Club Name
              </label>
              <input
                type="text"
                value={clubName}
                onChange={(e) => setClubName(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Currency Prefix
              </label>
              <input
                type="text"
                value={currencyPrefix}
                onChange={(e) => setCurrencyPrefix(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Station 1 Name
              </label>
              <input
                type="text"
                value={st1Name}
                onChange={(e) => setSt1Name(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                Station 2 Name
              </label>
              <input
                type="text"
                value={st2Name}
                onChange={(e) => setSt2Name(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              />
            </div>
          </div>
          <button
            type="submit"
            className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold"
          >
            Save Names
          </button>
        </form>

        <form
          onSubmit={handleSavePricing}
          className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-3.5"
        >
          <div>
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              Pricing Rates ({data.settings.currencyPrefix})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Applies to future sessions only. Existing and past bills stay snapshotted.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                1P · 30 Minutes
              </label>
              <input
                type="number"
                min={1}
                value={single30}
                onChange={(e) => setSingle30(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                1P · 60 Minutes
              </label>
              <input
                type="number"
                min={1}
                value={single60}
                onChange={(e) => setSingle60(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                2P · 30 Minutes
              </label>
              <input
                type="number"
                min={1}
                value={double30}
                onChange={(e) => setDouble30(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
                2P · 60 Minutes
              </label>
              <input
                type="number"
                min={1}
                value={double60}
                onChange={(e) => setDouble60(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
              />
            </div>
          </div>
          <button
            type="submit"
            className="min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold"
          >
            Update Pricing
          </button>
        </form>
      </div>

      {/* Security: Change PIN & Staff Accounts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={handleChangePin}
          className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-3.5"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-500" />
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              Change 4-Digit PIN
            </h2>
          </div>

          {isOwner && data.users.length > 1 && (
            <select
              value={pinTargetId}
              onChange={(e) => setPinTargetId(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
            >
              {data.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          )}

          <div className="grid grid-cols-2 gap-3">
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="New 4-digit PIN"
              className="min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tracking-widest"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="Confirm PIN"
              className="min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tracking-widest"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold"
          >
            Update PIN
          </button>
        </form>

        {isOwner && (
          <section className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-violet-500" />
              <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
                Accounts (Owner & Staff)
              </h2>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
              {data.users.map((u) => (
                <div key={u.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{u.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">{u.role}</p>
                  </div>
                  {data.users.length > 1 && u.id !== currentUser?.id && (
                    <button
                      type="button"
                      onClick={() => setRemovingUserId(u.id)}
                      aria-label={`Remove ${u.name}`}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddStaff} className="pt-3 border-t border-slate-200 dark:border-white/[0.06] grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                required
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="Name"
                className="sm:col-span-4 min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as UserRole)}
                className="sm:col-span-3 min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-2.5 text-sm"
              >
                <option value="staff">Staff</option>
                <option value="owner">Owner</option>
              </select>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                required
                value={staffPin}
                onChange={(e) => setStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="PIN"
                className="sm:col-span-3 min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tracking-widest"
              />
              <button
                type="submit"
                className="sm:col-span-2 min-h-[42px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center"
                aria-label="Add account"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>
          </section>
        )}
      </div>

      {/* JSON Backup & Restore */}
      <section className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-display font-semibold text-slate-900 dark:text-white">
              JSON Backup & Restore
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
              Last backup:{' '}
              {data.settings.lastBackupAtMillis
                ? formatDateTime(data.settings.lastBackupAtMillis)
                : 'Never backed up'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={exportBackupJson}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Export JSON Backup
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-800 dark:text-slate-100 text-sm font-semibold whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              Restore from JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(removingUserId)}
        title="Remove Account"
        description="This account will no longer be able to sign in. Existing audit and payment history stays preserved."
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          if (removingUserId) void removeUserAccount(removingUserId);
          setRemovingUserId(null);
        }}
        onCancel={() => setRemovingUserId(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingRestore?.data)}
        title="Confirm Backup Restore"
        description={`Restore ${pendingRestore?.data?.sessions.length ?? 0} sessions, ${pendingRestore?.data?.customers.length ?? 0} customers, and ${pendingRestore?.data?.expenses.length ?? 0} expenses?${
          pendingRestore?.droppedOrphanPayments
            ? ` (${pendingRestore.droppedOrphanPayments} orphan payment entries skipped.)`
            : ''
        }${
          pendingRestore?.clearedStaleStations
            ? ` (${pendingRestore.clearedStaleStations} stale console pointer cleared.)`
            : ''
        } This will replace current device records.`}
        confirmLabel="Restore Data"
        onConfirm={async () => {
          if (pendingRestore?.data) {
            await applyBackupRestore(pendingRestore.data);
          }
          setPendingRestore(null);
        }}
        onCancel={() => setPendingRestore(null)}
      />
    </div>
  );
};
