import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, Gamepad2, Lock, ShieldAlert, User } from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import {
  PIN_RULES,
  clearLockoutState,
  readLockoutState,
  recordFailedPinAttempt,
  verifyPin,
} from '../utils/security';

export const LockScreen: React.FC = () => {
  const { data, unlockWithUser } = useApp();
  const [selectedUserId, setSelectedUserId] = useState<string>(data.users[0]?.id ?? '');
  const [digits, setDigits] = useState<string>('');
  const [errorText, setErrorText] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [shake, setShake] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);

  const lastTapTimeRef = useRef<number>(0);
  const verifyingRef = useRef<boolean>(false);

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
      // Strict 180ms anti-double-tap debounce + lock while verifying or locked out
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

  // Desktop keyboard support
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
  }, [handleDigit, handleBackspace, handleClear]);

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[#F4F6FA] dark:bg-[#07090F] px-4 py-8 pt-safe pb-safe relative overflow-hidden">
      {/* Subtle ambient obsidian glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[520px] h-[520px] rounded-full bg-blue-600/12 dark:bg-blue-600/14 blur-[120px]" />
        <div className="absolute -bottom-32 right-1/4 w-[420px] h-[420px] rounded-full bg-violet-600/10 dark:bg-violet-600/12 blur-[120px]" />
      </div>

      <div className="relative z-10 w-full max-w-sm">
        <div className="flex flex-col items-center text-center mb-7">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 to-violet-600 p-[1px] shadow-xl shadow-blue-950/30 mb-4">
            <div className="w-full h-full rounded-[15px] bg-[#0B101D] flex items-center justify-center">
              <Gamepad2 className="w-8 h-8 text-blue-400" />
            </div>
          </div>
          <h1 className="text-2xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            {data.settings.clubName}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Enter your 4-digit access PIN
          </p>
        </div>

        {/* Account switcher when multiple accounts exist */}
        {data.users.length > 1 && (
          <div className="mb-5 flex flex-wrap justify-center gap-2">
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
                  className={`min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-white dark:bg-[#111623] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] hover:border-blue-500/40'
                  }`}
                >
                  <User className="w-4 h-4" />
                  {u.name}
                </button>
              );
            })}
          </div>
        )}

        <div className="rounded-3xl bg-white/95 dark:bg-[#0D111C]/95 border border-slate-200 dark:border-white/[0.08] p-6 shadow-2xl shadow-black/20">
          {/* Active user indicator */}
          <div className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-5">
            <Lock className="w-3.5 h-3.5" />
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {selectedUser?.name ?? 'Owner'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">{selectedUser?.role ?? 'owner'}</span>
          </div>

          {/* 4-dot PIN display */}
          <div
            className={`flex items-center justify-center gap-5 mb-5 ${shake ? 'animate-pin-shake' : ''}`}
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
          <div className="min-h-[28px] mb-4 flex items-center justify-center text-center">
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
                className="h-14 sm:h-16 rounded-2xl bg-slate-100 dark:bg-[#141A29] hover:bg-slate-200 dark:hover:bg-[#1C2438] active:scale-[0.96] disabled:opacity-40 disabled:cursor-not-allowed text-xl font-mono font-semibold text-slate-900 dark:text-white border border-transparent dark:border-white/[0.05] transition-all"
              >
                {num}
              </button>
            ))}

            <button
              type="button"
              disabled={isLockedOut || isVerifying || digits.length === 0}
              onClick={handleClear}
              className="h-14 sm:h-16 rounded-2xl bg-transparent hover:bg-slate-100 dark:hover:bg-white/[0.05] active:scale-[0.96] disabled:opacity-30 text-xs font-semibold text-slate-500 dark:text-slate-400 transition-all"
            >
              Clear
            </button>

            <button
              type="button"
              disabled={isLockedOut || isVerifying}
              onClick={() => handleDigit('0')}
              className="h-14 sm:h-16 rounded-2xl bg-slate-100 dark:bg-[#141A29] hover:bg-slate-200 dark:hover:bg-[#1C2438] active:scale-[0.96] disabled:opacity-40 disabled:cursor-not-allowed text-xl font-mono font-semibold text-slate-900 dark:text-white border border-transparent dark:border-white/[0.05] transition-all"
            >
              0
            </button>

            <button
              type="button"
              disabled={isLockedOut || isVerifying || digits.length === 0}
              onClick={handleBackspace}
              aria-label="Backspace"
              className="h-14 sm:h-16 rounded-2xl bg-transparent hover:bg-slate-100 dark:hover:bg-white/[0.05] active:scale-[0.96] disabled:opacity-30 flex items-center justify-center text-slate-600 dark:text-slate-300 transition-all"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
