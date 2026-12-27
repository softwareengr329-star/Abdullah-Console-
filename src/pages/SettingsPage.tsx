import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Copy,
  Download,
  KeyRound,
  Lock,
  Moon,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  X,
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
  loadReminderPrefs,
  registerPeriodicBackgroundSync,
  requestNotificationPermission,
  saveReminderPrefs,
  testBellAndNotification,
  type ReminderPreferences,
} from '../utils/notifications';
import {
  decryptBackupJson,
  encryptBackupJson,
  ensureOwnerKeypair,
  exportOwnerKeyBundle,
  importOwnerKeyBundle,
  isEncryptedBackupText,
} from '../utils/e2ee';
import { buildBackupPayload } from '../db/indexedDb';
import {
  subscribeClubVaultStatus,
  syncClubLiveStatus,
  type ClubVaultStatus,
} from '../services/bookings';
import { copyTextSafely } from '../utils/whatsapp';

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
    resetAllSystemData,
    syncClubVaultNow,
    cloudVaultSyncing,
    cloudVaultLastSyncMillis,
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
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetPin, setResetPin] = useState('');
  const [resetConfirmed, setResetConfirmed] = useState(false);
  const [resetting, setResetting] = useState(false);

  // Owner-only Encryption Vault state
  const [e2eeKeyId, setE2eeKeyId] = useState<string>('');
  const [vaultModal, setVaultModal] = useState<'none' | 'export-key' | 'import-key' | 'export-backup' | 'decrypt-backup'>('none');
  const [vaultPass, setVaultPass] = useState('');
  const [vaultPassConfirm, setVaultPassConfirm] = useState('');
  const [exportedKeyBundle, setExportedKeyBundle] = useState('');
  const [importKeyText, setImportKeyText] = useState('');
  const [encryptedBackupRaw, setEncryptedBackupRaw] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<ClubVaultStatus>({
    loading: true,
    serverKeyId: null,
    localKeyId: null,
    authorized: false,
    integrated: false,
  });
  const [confirmClaimOpen, setConfirmClaimOpen] = useState(false);
  const [reminderPrefs, setReminderPrefs] = useState<ReminderPreferences>(() => loadReminderPrefs());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOwner) return;
    const unsub = subscribeClubVaultStatus((status) => setVaultStatus(status));
    return () => unsub();
  }, [isOwner]);

  const toggleReminderPref = (key: keyof ReminderPreferences) => {
    const next: ReminderPreferences = { ...reminderPrefs, [key]: !reminderPrefs[key] };
    setReminderPrefs(next);
    saveReminderPrefs(next);
  };

  useEffect(() => {
    if (!isOwner) return;
    ensureOwnerKeypair()
      .then((kp) => {
        setE2eeKeyId(kp.keyId);
        void syncClubLiveStatus(data.settings, data.stations, data.sessions).catch(() => {});
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwner]);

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
      void registerPeriodicBackgroundSync();
      void testBellAndNotification();
      showToast('Background Bell & Time Alerts ON ho gaye!', 'success');
      return;
    }
    const result = await requestNotificationPermission();
    if (result === 'granted') {
      await updateClubSettings({ notificationsEnabled: true });
      void registerPeriodicBackgroundSync();
      void testBellAndNotification();
      showToast('Background Bell & Time Alerts ON ho gaye!', 'success');
    } else {
      showToast('Notification permission was not granted.', 'error');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (isEncryptedBackupText(text)) {
        setEncryptedBackupRaw(text);
        setVaultPass('');
        setVaultModal('decrypt-backup');
        return;
      }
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

  const handleExportEncryptedBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vaultPass.length < 6) {
      showToast('Passcode kam az kam 6 characters ka hona chahiye.', 'error');
      return;
    }
    if (vaultPass !== vaultPassConfirm) {
      showToast('Passcodes match nahi kar rahe.', 'error');
      return;
    }
    setVaultBusy(true);
    try {
      const plainJson = JSON.stringify(buildBackupPayload(data), null, 2);
      const encryptedText = await encryptBackupJson(plainJson, vaultPass);
      const blob = new Blob([encryptedText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `abdullah-console-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      await updateClubSettings({ lastBackupAtMillis: Date.now() });
      showToast('Encrypted backup download ho gaya!', 'success');
      setVaultModal('none');
      setVaultPass('');
      setVaultPassConfirm('');
    } catch {
      showToast('Encrypted backup export nahi ho saka.', 'error');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleDecryptBackupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultPass) return;
    setVaultBusy(true);
    try {
      const plainJson = await decryptBackupJson(encryptedBackupRaw, vaultPass);
      const validation = inspectBackupJson(plainJson);
      if (!validation.valid) {
        showToast(validation.error ?? 'Invalid backup data.', 'error');
      } else {
        setVaultModal('none');
        setVaultPass('');
        setEncryptedBackupRaw('');
        setPendingRestore(validation);
      }
    } catch {
      showToast('Passcode ghalat hai — file decrypt nahi ho saki.', 'error');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleExportOwnerKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vaultPass.length < 6) {
      showToast('Passcode kam az kam 6 characters ka hona chahiye.', 'error');
      return;
    }
    if (vaultPass !== vaultPassConfirm) {
      showToast('Passcodes match nahi kar rahe.', 'error');
      return;
    }
    setVaultBusy(true);
    try {
      const bundle = await exportOwnerKeyBundle(vaultPass);
      setExportedKeyBundle(bundle);
      showToast('Encrypted Owner Key tayar hai — bhai ko privately bhej dein!', 'success');
    } catch {
      showToast('Key export nahi ho saki.', 'error');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleImportOwnerKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importKeyText.trim() || !vaultPass) return;
    setVaultBusy(true);
    try {
      const info = await importOwnerKeyBundle(importKeyText, vaultPass);
      setE2eeKeyId(info.keyId);
      void syncClubLiveStatus(data.settings, data.stations, data.sessions).catch(() => {});
      showToast(`Owner Key import ho gayi (${info.keyId})! Ab encrypted bookings open hongi.`, 'success');
      setVaultModal('none');
      setImportKeyText('');
      setVaultPass('');
    } catch {
      showToast('Key ya passcode ghalat hai — import fail ho gaya.', 'error');
    } finally {
      setVaultBusy(false);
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

          <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Bell &amp; Background Alerts 🔔
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Time poora hone aur nayi online booking par notification bell baje gi (app minimize/lock mein bhi)
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void testBellAndNotification();
                    showToast('Test Bell 🔔 baj gayi!', 'info');
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 text-blue-700 dark:text-blue-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  Test Bell 🔔
                </button>
                <button
                  type="button"
                  onClick={handleToggleNotifications}
                  className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    data.settings.notificationsEnabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Bell className="w-3.5 h-3.5" />
                  {data.settings.notificationsEnabled ? 'Enabled' : 'Enable'}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Closed-app alerts ke liye phone par <strong>Install App (Home Screen)</strong> aur Notification permission Allow rakhein.
            </p>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-white/[0.06] space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Smart Reminders (Bell &amp; Alerts)
            </p>
            <div className="divide-y divide-slate-200/70 dark:divide-white/[0.05]">
              {(
                [
                  { key: 'sessionAlerts', label: 'Session 10m & Time Complete' },
                  { key: 'bookingAlerts', label: 'New & Upcoming Online Bookings (15m before)' },
                  { key: 'pendingAlerts', label: 'Pending Bills (Udhaar) Reminder' },
                  { key: 'gallaAlerts', label: 'Daily Closing (Galla) after 9 PM' },
                  ...(isOwner ? [{ key: 'backupAlerts' as const, label: 'Weekly Backup Safety (Owner)' }] : []),
                ] as Array<{ key: keyof ReminderPreferences; label: string }>
              ).map((item) => {
                const enabled = reminderPrefs[item.key];
                return (
                  <div key={item.key} className="py-2 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-600 dark:text-slate-300">{item.label}</span>
                    <button
                      type="button"
                      onClick={() => toggleReminderPref(item.key)}
                      aria-pressed={enabled}
                      className={`min-w-[54px] min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        enabled
                          ? 'bg-blue-600/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300'
                          : 'bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {enabled ? 'On' : 'Off'}
                    </button>
                  </div>
                );
              })}
            </div>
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
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setVaultPass('');
                  setVaultPassConfirm('');
                  setVaultModal('export-backup');
                }}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold whitespace-nowrap"
              >
                <Lock className="w-4 h-4" />
                Encrypted Backup
              </button>
            )}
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

      {/* Owner-Only Privacy & End-to-End Encryption Vault */}
      {isOwner && (
        <section className="rounded-2xl bg-emerald-500/[0.05] dark:bg-emerald-950/20 border border-emerald-500/30 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <h2 className="text-base font-display font-bold text-slate-900 dark:text-white">
                  End-to-End Encryption Vault (Owners Only)
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  Online bookings aur QR check-ins ke naam, phone aur notes customer ke phone par hi encrypt ho kar cloud mein save hote hain.
                  Sirf Abdullah aur us ke bhai (jinke paas yeh Master Key hogi) bookings dekh sakte hain — kisi aur device ya developer ko show nahi hongi.
                </p>
                <div className="mt-2 space-y-1 text-xs font-mono">
                  <p className={vaultStatus.authorized ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-amber-700 dark:text-amber-400 font-semibold'}>
                    {vaultStatus.loading
                      ? 'Checking pairing status...'
                      : vaultStatus.authorized
                        ? 'Status: Paired & Active (Bookings Visible)'
                        : 'Status: Not Paired (Bookings Hidden on This Device)'}
                  </p>
                  {e2eeKeyId && (
                    <p className="text-slate-600 dark:text-slate-300">
                      This Device Key: {e2eeKeyId}
                      {vaultStatus.serverKeyId ? ` · Club Master: ${vaultStatus.serverKeyId}` : ''}
                    </p>
                  )}
                  {!vaultStatus.loading && (
                    <p
                      className={
                        vaultStatus.integrated
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-amber-700 dark:text-amber-400 font-semibold'
                      }
                    >
                      {vaultStatus.integrated
                        ? 'Booking Portal: Integrated & Locked Permanently'
                        : 'Booking Portal: Pending One-Time Setup (open /?book=1 once)'}
                    </p>
                  )}
                  {vaultStatus.authorized && (
                    <p className="text-emerald-700/90 dark:text-emerald-300/90">
                      Cloud Sync:{' '}
                      {cloudVaultSyncing
                        ? 'Syncing...'
                        : cloudVaultLastSyncMillis
                          ? `Synced ${formatDateTime(cloudVaultLastSyncMillis)}`
                          : 'Ready to sync'}
                    </p>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {vaultStatus.authorized && (
                <button
                  type="button"
                  disabled={cloudVaultSyncing}
                  onClick={() => void syncClubVaultNow()}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                >
                  <RotateCcw className={`w-4 h-4 ${cloudVaultSyncing ? 'animate-spin' : ''}`} />
                  {cloudVaultSyncing ? 'Syncing...' : 'Sync Now'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setVaultPass('');
                  setVaultPassConfirm('');
                  setExportedKeyBundle('');
                  setVaultModal('export-key');
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap"
              >
                <KeyRound className="w-4 h-4" />
                Export Key (Brother)
              </button>
              <button
                type="button"
                onClick={() => {
                  setVaultPass('');
                  setImportKeyText('');
                  setVaultModal('import-key');
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.14] text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                Import Key
              </button>
              {!vaultStatus.loading && !vaultStatus.authorized && !vaultStatus.integrated && (
                <button
                  type="button"
                  onClick={() => setConfirmClaimOpen(true)}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap"
                >
                  <ShieldCheck className="w-4 h-4" />
                  Set as Main Owner Key
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      <ConfirmDialog
        open={confirmClaimOpen}
        title="Set This Device as Main Owner Key?"
        description="Sirf Abdullah ke main phone par yeh dabayein! Is se club ki Master Encryption Key is device se lock ho jaye gi. Phir Export Key (Brother) se wohi key bhai ke phone mein import kar dein — uske ilawa kisi aur device par koi booking show nahi hogi."
        confirmLabel="Lock This Key"
        onCancel={() => setConfirmClaimOpen(false)}
        onConfirm={async () => {
          setConfirmClaimOpen(false);
          try {
            const kp = await ensureOwnerKeypair();
            setE2eeKeyId(kp.keyId);
            await syncClubLiveStatus(data.settings, data.stations, data.sessions, {
              forcePublishKey: true,
            });
            await syncClubVaultNow({ expectedServerKeyId: kp.keyId, quiet: true });
            showToast(`Club Master Key lock & encrypted cloud sync ho gaya (${kp.keyId})!`, 'success');
          } catch (err) {
            if (err instanceof Error && err.message === 'PORTAL_LOCKED') {
              showToast('Booking portal pehle se permanently lock hai aur change nahi ho sakta.', 'error');
            } else {
              showToast('Key lock nahi ho saki — internet check karein.', 'error');
            }
          }
        }}
      />

      {/* Owner-Only Full System Reset */}
      {isOwner && (
        <section className="rounded-2xl bg-red-500/[0.06] dark:bg-red-950/25 border border-red-500/35 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/15 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400" />
              </div>
              <div>
                <h2 className="text-base font-display font-bold text-red-700 dark:text-red-300">
                  Full System Reset (Owner Only)
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  Saare sessions, pending/paid bills, payments, customers, waiting list, expenses aur Galla records clear karein.
                  Owner account/PIN, pricing aur console names safe rahein ge. Staff yeh option use nahi kar sakta.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setResetPin('');
                setResetConfirmed(false);
                setResetModalOpen(true);
              }}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold whitespace-nowrap shrink-0 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              Reset All Data
            </button>
          </div>
        </section>
      )}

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

      {/* Owner PIN-Verified Full System Reset Modal */}
      {isOwner && resetModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => !resetting && setResetModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-red-500/35 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-500 shrink-0" />
                <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white">
                  Poora System Reset Karein?
                </h3>
              </div>
              <button
                type="button"
                disabled={resetting}
                onClick={() => setResetModalOpen(false)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] -mt-1 -mr-1 flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-red-500/10 border border-red-500/25 p-3 text-xs text-red-800 dark:text-red-200 space-y-1 leading-relaxed">
              <p className="font-semibold">Yeh sab permanently clear ho jaye ga:</p>
              <p>• All sessions, Pending &amp; Paid bills, Payment history</p>
              <p>• Customers, Walk-in Waiting List, Expenses, Daily Closing (Galla), Audit logs</p>
              <p className="pt-1 text-emerald-700 dark:text-emerald-300 font-medium">
                Safe rahe ga: Owner PIN/accounts, Pricing rates, Club &amp; PS5 names.
              </p>
            </div>

            <button
              type="button"
              onClick={exportBackupJson}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition-colors"
            >
              <Download className="w-4 h-4" />
              Pehle Backup JSON Download Karein (Recommended)
            </button>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!resetConfirmed || resetPin.length !== 4) return;
                setResetting(true);
                try {
                  const ok = await resetAllSystemData(resetPin);
                  if (ok) {
                    setResetModalOpen(false);
                    setResetPin('');
                    setResetConfirmed(false);
                  }
                } finally {
                  setResetting(false);
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Confirm karne ke liye apna Owner 4-digit PIN likhein
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  required
                  value={resetPin}
                  onChange={(e) => setResetPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="Enter 4-digit Owner PIN"
                  className="w-full min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm font-mono tracking-widest text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/60"
                />
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={resetConfirmed}
                  onChange={(e) => setResetConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-red-600"
                />
                <span>
                  Main samajhta hoon ke is device ka saara purana data permanently clear ho jaye ga aur wapas nahi aaye ga.
                </span>
              </label>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => setResetModalOpen(false)}
                  className="min-h-[46px] rounded-xl bg-slate-100 dark:bg-white/[0.08] text-slate-800 dark:text-slate-200 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetting || !resetConfirmed || resetPin.length !== 4}
                  className="min-h-[46px] rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-45 text-white text-sm font-bold transition-colors"
                >
                  {resetting ? 'Resetting...' : 'Reset All Data'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Vault Modals: Export Key / Import Key / Encrypted Backup / Decrypt Backup */}
      {isOwner && vaultModal !== 'none' && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => !vaultBusy && setVaultModal('none')}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white">
                {vaultModal === 'export-key'
                  ? 'Export Owner Key (Brother Device)'
                  : vaultModal === 'import-key'
                    ? 'Import Owner Key'
                    : vaultModal === 'export-backup'
                      ? 'Export Encrypted Backup'
                      : 'Decrypt Backup File'}
              </h3>
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => setVaultModal('none')}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] -mt-1 -mr-1 flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {vaultModal === 'export-key' && !exportedKeyBundle && (
              <form onSubmit={handleExportOwnerKey} className="space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Ek strong passcode (min 6 characters) set karein. Key is passcode se lock hogi — sirf bhai ko yeh code aur passcode alag se bhejein.
                </p>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={vaultPass}
                  onChange={(e) => setVaultPass(e.target.value)}
                  placeholder="Secret Passcode (min 6 chars)"
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={vaultPassConfirm}
                  onChange={(e) => setVaultPassConfirm(e.target.value)}
                  placeholder="Confirm Passcode"
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={vaultBusy}
                  className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold"
                >
                  {vaultBusy ? 'Locking Key...' : 'Generate Transfer Code'}
                </button>
              </form>
            )}

            {vaultModal === 'export-key' && exportedKeyBundle && (
              <div className="space-y-3">
                <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                  Copy kar ke bhai ke phone mein &quot;Import Key&quot; mein paste kar dein (same passcode ke sath):
                </p>
                <textarea
                  readOnly
                  value={exportedKeyBundle}
                  rows={5}
                  className="w-full rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 p-3 text-[11px] font-mono break-all"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyTextSafely(exportedKeyBundle);
                      if (ok) {
                        setKeyCopied(true);
                        showToast('Encrypted key code copied.', 'success');
                        setTimeout(() => setKeyCopied(false), 1800);
                      }
                    }}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    {keyCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {keyCopied ? 'Copied!' : 'Copy Code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([exportedKeyBundle], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `abdullah-club-owner-key-${e2eeKeyId || 'master'}.json`;
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                      showToast('Key file download ho gayi — bhai ko privately bhej dein!', 'success');
                    }}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    Save Key File
                  </button>
                </div>
                <p className="text-[11px] text-amber-600 dark:text-amber-300 leading-snug">
                  Safety tip: Key file aur passcode alag alag bhejein (jaise file WhatsApp par, passcode call/SMS par).
                </p>
              </div>
            )}

            {vaultModal === 'import-key' && (
              <form onSubmit={handleImportOwnerKey} className="space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Abdullah ke device se exported encrypted key code aur us ka passcode yahan paste karein.
                </p>
                <textarea
                  required
                  value={importKeyText}
                  onChange={(e) => setImportKeyText(e.target.value)}
                  rows={4}
                  placeholder="Paste encrypted key code here..."
                  className="w-full rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 p-3 text-[11px] font-mono"
                />
                <input
                  type="password"
                  required
                  value={vaultPass}
                  onChange={(e) => setVaultPass(e.target.value)}
                  placeholder="Secret Passcode"
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={vaultBusy}
                  className="w-full min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold"
                >
                  {vaultBusy ? 'Importing...' : 'Unlock & Activate Key'}
                </button>
              </form>
            )}

            {vaultModal === 'export-backup' && (
              <form onSubmit={handleExportEncryptedBackup} className="space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Aap ka poora backup AES-256 encryption se lock hoga — is passcode ke bina koi file open nahi kar sake ga.
                </p>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={vaultPass}
                  onChange={(e) => setVaultPass(e.target.value)}
                  placeholder="Backup Passcode (min 6 chars)"
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={vaultPassConfirm}
                  onChange={(e) => setVaultPassConfirm(e.target.value)}
                  placeholder="Confirm Passcode"
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={vaultBusy}
                  className="w-full min-h-[46px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold"
                >
                  {vaultBusy ? 'Encrypting...' : 'Download Encrypted Backup'}
                </button>
              </form>
            )}

            {vaultModal === 'decrypt-backup' && (
              <form onSubmit={handleDecryptBackupSubmit} className="space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Yeh encrypted backup file hai. Restore karne ke liye is ka passcode likhein.
                </p>
                <input
                  type="password"
                  required
                  value={vaultPass}
                  onChange={(e) => setVaultPass(e.target.value)}
                  placeholder="Backup Passcode"
                  className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={vaultBusy}
                  className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold"
                >
                  {vaultBusy ? 'Decrypting...' : 'Decrypt & Preview Restore'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
