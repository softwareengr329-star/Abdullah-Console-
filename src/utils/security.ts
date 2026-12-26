const LOCKOUT_KEY = 'ac_pin_lockout_v1';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 30_000;

export interface LockoutState {
  failedAttempts: number;
  lockoutUntilMillis: number;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSaltHex(byteLength = 16): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function hashPinWithSalt(pin: string, saltHex: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`${saltHex}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export async function verifyPin(pin: string, saltHex: string, expectedHashHex: string): Promise<boolean> {
  const computed = await hashPinWithSalt(pin, saltHex);
  if (computed.length !== expectedHashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ expectedHashHex.charCodeAt(i);
  }
  return diff === 0;
}

export function readLockoutState(): LockoutState {
  try {
    const raw = localStorage.getItem(LOCKOUT_KEY);
    if (!raw) return { failedAttempts: 0, lockoutUntilMillis: 0 };
    const parsed = JSON.parse(raw) as Partial<LockoutState>;
    const failedAttempts = typeof parsed.failedAttempts === 'number' ? Math.max(0, parsed.failedAttempts) : 0;
    const lockoutUntilMillis =
      typeof parsed.lockoutUntilMillis === 'number' ? Math.max(0, parsed.lockoutUntilMillis) : 0;
    // If lockout has expired, keep failedAttempts reset to 0 cleanly
    if (lockoutUntilMillis > 0 && Date.now() >= lockoutUntilMillis) {
      const clean = { failedAttempts: 0, lockoutUntilMillis: 0 };
      localStorage.setItem(LOCKOUT_KEY, JSON.stringify(clean));
      return clean;
    }
    return { failedAttempts, lockoutUntilMillis };
  } catch {
    return { failedAttempts: 0, lockoutUntilMillis: 0 };
  }
}

export function recordFailedPinAttempt(): LockoutState {
  const current = readLockoutState();
  const nextAttempts = current.failedAttempts + 1;
  const nextState: LockoutState =
    nextAttempts >= MAX_FAILED_ATTEMPTS
      ? { failedAttempts: nextAttempts, lockoutUntilMillis: Date.now() + LOCKOUT_DURATION_MS }
      : { failedAttempts: nextAttempts, lockoutUntilMillis: 0 };
  try {
    localStorage.setItem(LOCKOUT_KEY, JSON.stringify(nextState));
  } catch {
    // Ignore storage quota errors
  }
  return nextState;
}

export function clearLockoutState(): void {
  try {
    localStorage.removeItem(LOCKOUT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export const PIN_RULES = {
  maxAttempts: MAX_FAILED_ATTEMPTS,
  lockoutMs: LOCKOUT_DURATION_MS,
  tapDebounceMs: 180,
};
