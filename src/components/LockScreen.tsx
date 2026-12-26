import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, Gamepad2, KeyRound, Loader2, Lock, ShieldAlert, Upload, User, X } from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import { fetchClubMasterKeyId } from '../services/bookings';
import { importOwnerKeyBundle } from '../utils/e2ee';
import {
  PIN_RULES,
  clearLockoutState,
  readLockoutState,
  recordFailedPinAttempt,
  verifyPin,
} from '../utils/security';

const ABDULLAH_PHOTO_SRC = '/assets/aistudio/Screenshot_20261226-230949_9b273b00.png';

export const LockScreen: React.FC = () => {
  const { data, unlockWithUser } = useApp();
  const [selectedUserId, setSelectedUserId] = useState<string>(data.users[0]?.id ?? '');
  const [digits, setDigits] = useState<string>('');
  const [errorText, setErrorText] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [shake, setShake] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);
  const [photoFailed, setPhotoFailed] = useState(false);

  // Login with Encrypted Owner Key modal state
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [keyBundleInput, setKeyBundleInput] = useState('');
  const [keyPasscode, setKeyPasscode] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState('');

  const lastTapTimeRef = useRef<number>(0);
  const verifyingRef = useRef<boolean>(false);
  const keyFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!data.users.some((u) => u.id === selectedUserId) && data.users[0]) {
      setSelectedUserId(data.users[0].id);
    }
  }, [data.users, selectedUserId]);

  const syncLockout = useCallback(() => {
    const state = readLockoutState();
    const remainingMs = Math.max(0, state.lockoutUntilMillis - Date.now());
    setLockoutSeconds(Math.ceil(remainingMs / 1000));
  }, []);

  useEffect(() => {
    syncLockout();
    const id = window.setInterval(syncLockout, 250);
    return () => window.clearInterval(id);
  }, [syncLockout]);

  const selectedUser = data.users.find((u) => u.id === selectedUserId) ?? data.users[0];
  const isLockedOut = lockoutSeconds > 0;

  const submitPin = useCallback(
    async (candidate: string) => {
      if (!selectedUser || verifyingRef.current) return;
      const curLock = readLockoutState();
      if (curLock.lockoutUntilMillis > Date.now()) {
        syncLockout();
        setDigits('');
        return;
      }

      verifyingRef.current = true;
      setIsVerifying(true);
      setErrorText('');

      try {
        const valid = await verifyPin(candidate, selectedUser.pinSalt, selectedUser.pinHash);
        if (valid) {
          clearLockoutState();
          setDigits('');
          setErrorText('');
          unlockWithUser(selectedUser);
        } else {
          const next = recordFailedPinAttempt();
          setDigits('');
          setShake(true);
          setTimeout(() => setShake(false), 300);
          if (next.lockoutUntilMillis > Date.now()) {
            const secs = Math.ceil((next.lockoutUntilMillis - Date.now()) / 1000);
            setLockoutSeconds(secs);
            setErrorText(`Too many wrong attempts. Locked for ${secs}s.`);
          } else {
            const left = Math.max(0, PIN_RULES.maxAttempts - next.failedAttempts);
            setErrorText(`Incorrect PIN. ${left} attempt${left === 1 ? '' : 's'} remaining.`);
          }
        }
      } finally {
        verifyingRef.current = false;
        setIsVerifying(false);
      }
    },
    [selectedUser, syncLockout, unlockWithUser]
  );

  const handleDigit = useCallback(
    (d: string) => {
      const now = Date.now();
      if (now - lastTapTimeRef.current < PIN_RULES.tapDebounceMs) return;
      if (verifyingRef.current || isLockedOut) return;
      lastTapTimeRef.current = now;

      setDigits((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + d;
        if (next.length === 4) {
          void submitPin(next);
        }
        return next;
      });
      setErrorText('');
    },
    [isLockedOut, submitPin]
  );

  const handleBackspace = useCallback(() => {
    const now = Date.now();
    if (now - lastTapTimeRef.current < PIN_RULES.tapDebounceMs) return;
    if (verifyingRef.current || isLockedOut) return;
    lastTapTimeRef.current = now;
    setDigits((prev) => prev.slice(0, -1));
  }, [isLockedOut]);

  const handleClear = useCallback(() => {
    if (verifyingRef.current || isLockedOut) return;
    setDigits('');
    setErrorText('');
  }, [isLockedOut]);

  // Desktop keyboard support (paused while Encrypted Key modal is open)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (keyModalOpen) {
        if (e.key === 'Escape' && !keyBusy) setKeyModalOpen(false);
        return;
      }
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDigit, handleBackspace, handleClear, keyBusy, keyModalOpen]);

  const handleEncryptedKeyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyBundleInput.trim() || !keyPasscode) return;
    setKeyBusy(true);
    setKeyError('');
    try {
      const serverMasterKeyId = await fetchClubMasterKeyId();
      await importOwnerKeyBundle(keyBundleInput.trim(), keyPasscode, serverMasterKeyId);
      clearLockoutState();
      setKeyBundleInput('');
      setKeyPasscode('');
      setKeyModalOpen(false);
      const ownerAccount =
        data.users.find((u) => u.role === 'owner') ?? selectedUser ?? data.users[0];
      if (ownerAccount) {
        unlockWithUser(ownerAccount);
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'KEY_MISMATCH') {
        setKeyError(
          'Yeh key is club ki locked Master Key se match nahi karti. Abdullah ke phone se exported sahi key paste karein.'
        );
      } else {
        setKeyError('Encrypted key code ya passcode ghalat hai. Dobara check karein.');
      }
    } finally {
      setKeyBusy(false);
    }
  };

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[#F4F6FA] dark:bg-[#07090F] px-4 py-6 sm:py-10 pt-safe pb-safe relative overflow-hidden">
      {/* Subtle ambient background */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[560px] h-[560px] rounded-full bg-blue-600/10 dark:bg-blue-600/12 blur-[120px]" />
        <div className="absolute -bottom-32 right-1/4 w-[440px] h-[440px] rounded-full bg-slate-500/8 dark:bg-violet-600/10 blur-[120px]" />
      </div>

      {/* Responsive split layout: centered portrait + PIN pad on mobile, balanced 2-column showcase on desktop */}
      <div className="relative z-10 w-full max-w-sm lg:max-w-4xl lg:grid lg:grid-cols-12 lg:items-stretch lg:rounded-3xl lg:overflow-hidden lg:border lg:border-slate-200 dark:lg:border-white/[0.08] lg:bg-white/95 dark:lg:bg-[#0D111C]/95 lg:shadow-2xl lg:shadow-black/25">
        {/* Desktop Editorial Portrait Column */}
        <div className="hidden lg:block lg:col-span-6 relative min-h-[540px] bg-[#0B101D] overflow-hidden">
          {!photoFailed ? (
            <img
              src={ABDULLAH_PHOTO_SRC}
              alt={data.settings.clubName}
              referrerPolicy="no-referrer"
              onError={() => setPhotoFailed(true)}
              className="absolute inset-0 w-full h-full object-cover object-[50%_22%]"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#0B101D] via-[#11192D] to-[#1A1432]">
              <Gamepad2 className="w-20 h-20 text-blue-400/70" />
            </div>
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent"
          />
          <div className="absolute inset-x-0 bottom-0 p-8 text-left">
            <p className="text-xs font-medium tracking-wide text-blue-300/95 mb-1.5">
              PS5 Gaming Club Manager
            </p>
            <h1 className="text-3xl font-display font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
              {data.settings.clubName}
            </h1>
            <p className="mt-2 text-sm text-slate-200/85 leading-relaxed">
              Live console timers · Exact billing · Smart reminders
            </p>
          </div>
        </div>

        {/* PIN Entry Column (full width on mobile, right column on desktop) */}
        <div className="lg:col-span-6 flex flex-col justify-center lg:p-10">
          {/* Mobile Header with Abdullah Portrait Avatar */}
          <div className="flex flex-col items-center text-center mb-6 lg:hidden">
            <div className="relative mb-3.5">
              {!photoFailed ? (
                <div className="w-24 h-24 rounded-full p-[3px] bg-gradient-to-br from-blue-500 to-violet-500 shadow-xl shadow-blue-950/35">
                  <img
                    src={ABDULLAH_PHOTO_SRC}
                    alt={data.settings.clubName}
                    referrerPolicy="no-referrer"
                    onError={() => setPhotoFailed(true)}
                    className="w-full h-full rounded-full object-cover object-[50%_28%] border-2 border-[#F4F6FA] dark:border-[#07090F]"
                  />
                </div>
              ) : (
                <div className="w-20 h-20 rounded-2xl bg-[#0B101D] border border-blue-500/40 flex items-center justify-center shadow-xl">
                  <Gamepad2 className="w-9 h-9 text-blue-400" />
                </div>
              )}
            </div>
            <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
              {data.settings.clubName}
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Enter your 4-digit access PIN
            </p>
          </div>

          {/* Desktop Right-Panel Heading */}
          <div className="hidden lg:block mb-6">
            <h2 className="text-xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
              Unlock Console
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Enter your 4-digit access PIN to continue
            </p>
          </div>

          {/* Account switcher when multiple accounts exist */}
          {data.users.length > 1 && (
            <div className="mb-5 flex flex-wrap justify-center lg:justify-start gap-2">
              {data.users.map((u) => {
                const active = u.id === selectedUser?.id;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setSelectedUserId(u.id);
                      setDigits('');
                      setErrorText('');
                    }}
                    className={`min-h-[42px] inline-flex items-center gap-2 px-4 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-[#111623] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-blue-500/40'
                    }`}
                  >
                    <User className="w-4 h-4 shrink-0" />
                    {u.name}
                  </button>
                );
              })}
            </div>
          )}

          {/* PIN Card (elevated on mobile, seamless inside desktop split panel) */}
          <div className="rounded-3xl lg:rounded-none bg-white/95 dark:bg-[#0D111C]/95 lg:bg-transparent dark:lg:bg-transparent border border-slate-200 dark:border-white/[0.08] lg:border-0 p-6 lg:p-0 shadow-2xl shadow-black/20 lg:shadow-none">
            {/* Active user metadata */}
            <div className="flex items-center justify-center lg:justify-start gap-2 text-xs text-slate-500 dark:text-slate-400 mb-5">
              <Lock className="w-3.5 h-3.5" />
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {selectedUser?.name ?? 'Owner'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">{selectedUser?.role ?? 'owner'}</span>
            </div>

            {/* 4-dot PIN display */}
            <div
              className={`flex items-center justify-center lg:justify-start gap-5 mb-5 ${shake ? 'animate-pin-shake' : ''}`}
              aria-label={`Entered ${digits.length} of 4 digits`}
            >
              {[0, 1, 2, 3].map((idx) => {
                const filled = idx < digits.length;
                return (
                  <div
                    key={idx}
                    className={`w-4 h-4 rounded-full transition-all duration-150 ${
                      filled
                        ? 'bg-gradient-to-br from-blue-500 to-violet-500 scale-110 shadow-md shadow-blue-500/40'
                        : 'bg-slate-200 dark:bg-white/15 border border-slate-300 dark:border-white/10'
                    }`}
                  />
                );
              })}
            </div>

            {/* Error or lockout countdown */}
            <div className="min-h-[26px] mb-4 flex items-center justify-center lg:justify-start text-center lg:text-left">
              {isLockedOut ? (
                <div className="inline-flex items-center gap-2 text-sm font-medium text-red-500 dark:text-red-400 font-mono tabular-nums">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Keypad locked ({lockoutSeconds}s)</span>
                </div>
              ) : errorText ? (
                <p className="text-xs font-medium text-red-500 dark:text-red-400">{errorText}</p>
              ) : isVerifying ? (
                <p className="text-xs text-blue-500 font-medium">Verifying...</p>
              ) : null}
            </div>

            {/* Numeric keypad with large >=56px touch targets */}
            <div className="grid grid-cols-3 gap-3 select-none">
              {keys.map((num) => (
                <button
                  key={num}
                  type="button"
                  disabled={isLockedOut || isVerifying}
                  onClick={() => handleDigit(num)}
                  className="h-14 sm:h-15 rounded-2xl bg-slate-100 dark:bg-[#141A29] hover:bg-slate-200 dark:hover:bg-[#1C2438] active:scale-[0.96] disabled:opacity-40 disabled:cursor-not-allowed text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-white border border-transparent dark:border-white/[0.06] transition-all"
                >
                  {num}
                </button>
              ))}

              <button
                type="button"
                disabled={isLockedOut || isVerifying || digits.length === 0}
                onClick={handleClear}
                className="h-14 sm:h-15 rounded-2xl bg-transparent hover:bg-slate-100 dark:hover:bg-white/[0.05] active:scale-[0.96] disabled:opacity-30 text-xs font-semibold text-slate-500 dark:text-slate-400 transition-all whitespace-nowrap"
              >
                Clear
              </button>

              <button
                type="button"
                disabled={isLockedOut || isVerifying}
                onClick={() => handleDigit('0')}
                className="h-14 sm:h-15 rounded-2xl bg-slate-100 dark:bg-[#141A29] hover:bg-slate-200 dark:hover:bg-[#1C2438] active:scale-[0.96] disabled:opacity-40 disabled:cursor-not-allowed text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-white border border-transparent dark:border-white/[0.06] transition-all"
              >
                0
              </button>

              <button
                type="button"
                disabled={isLockedOut || isVerifying || digits.length === 0}
                onClick={handleBackspace}
                aria-label="Backspace"
                className="h-14 sm:h-15 rounded-2xl bg-transparent hover:bg-slate-100 dark:hover:bg-white/[0.05] active:scale-[0.96] disabled:opacity-30 flex items-center justify-center text-slate-600 dark:text-slate-300 transition-all"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>

            {/* Alternative Login: Encrypted Owner Key */}
            <div className="mt-5 pt-4 border-t border-slate-200 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setKeyError('');
                  setKeyModalOpen(true);
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600/12 hover:bg-emerald-600/20 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <KeyRound className="w-4 h-4 shrink-0" />
                Login with Encrypted Key
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Encrypted Owner Key Login Modal */}
      {keyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => !keyBusy && setKeyModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-emerald-500/30 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-emerald-500 shrink-0" />
                <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white">
                  Login with Encrypted Key
                </h3>
              </div>
              <button
                type="button"
                disabled={keyBusy}
                onClick={() => setKeyModalOpen(false)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] -mt-1 -mr-1 flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Abdullah ke device se exported encrypted key code aur secret passcode dalein. Sirf sahi Master Key wale device par hi private bookings aur owner access khule ga.
            </p>

            <form onSubmit={handleEncryptedKeyLogin} className="space-y-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Encrypted Key Code
                  </label>
                  <button
                    type="button"
                    onClick={() => keyFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Load Key File
                  </button>
                  <input
                    ref={keyFileInputRef}
                    type="file"
                    accept="application/json,.json,.txt"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const text = await file.text();
                        setKeyBundleInput(text.trim());
                        setKeyError('');
                      } catch {
                        setKeyError('Key file read nahi ho saki.');
                      } finally {
                        if (keyFileInputRef.current) keyFileInputRef.current.value = '';
                      }
                    }}
                  />
                </div>
                <textarea
                  required
                  rows={4}
                  value={keyBundleInput}
                  onChange={(e) => {
                    setKeyBundleInput(e.target.value);
                    setKeyError('');
                  }}
                  placeholder='Key file select karein ya code paste karein...'
                  className="w-full rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 p-3 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Secret Passcode
                </label>
                <input
                  type="password"
                  required
                  value={keyPasscode}
                  onChange={(e) => {
                    setKeyPasscode(e.target.value);
                    setKeyError('');
                  }}
                  placeholder="Enter key passcode"
                  className="w-full min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                />
              </div>

              {keyError && (
                <div className="rounded-xl bg-red-500/12 border border-red-500/30 px-3 py-2 flex items-start gap-2 text-xs text-red-600 dark:text-red-300">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{keyError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={keyBusy}
                  onClick={() => setKeyModalOpen(false)}
                  className="min-h-[46px] rounded-xl bg-slate-100 dark:bg-white/[0.08] text-slate-800 dark:text-slate-200 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={keyBusy || !keyBundleInput.trim() || !keyPasscode}
                  className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-sm font-bold transition-colors"
                >
                  {keyBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {keyBusy ? 'Verifying...' : 'Verify & Unlock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
