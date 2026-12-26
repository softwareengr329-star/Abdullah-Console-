import type { GameSession, LiveSessionMetrics, PackageMinutes, PlayerType, PricingRates } from '../types';

export function getPackagePrice(
  pricing: PricingRates,
  playerType: PlayerType,
  packageMinutes: PackageMinutes
): number {
  if (playerType === '1P') {
    return packageMinutes === 30 ? pricing.single30 : pricing.single60;
  }
  return packageMinutes === 30 ? pricing.double30 : pricing.double60;
}

/**
 * Exact proportional billing using BigInt rational arithmetic (zero floating-point drift).
 * Formula: Bill = (Billable Seconds / (Selected Package Minutes * 60)) * Selected Package Price
 * Returns exactPaisa (hundredths of a PKR, rounded half-up only for display precision)
 * and roundedPkr (final payable whole PKR, rounded half-up).
 */
export function calculateProportionalBill(
  billableSeconds: number,
  packageMinutes: number,
  packagePrice: number
): { exactPaisa: number; roundedPkr: number; ratePerMinutePaisa: number } {
  const safeSeconds = Math.max(0, Math.floor(billableSeconds));
  const totalPackageSeconds = Math.max(1, Math.floor(packageMinutes * 60));
  const pricePaisa = BigInt(Math.max(0, Math.round(packagePrice * 100)));
  const den = BigInt(totalPackageSeconds);
  const num = BigInt(safeSeconds) * pricePaisa;

  // Half-up rounding to nearest paisa (1/100 PKR)
  const exactPaisaBig = (num * 2n + den) / (2n * den);
  // Half-up rounding to nearest whole PKR (100 paisa)
  const roundedPkrBig = (num + den * 50n) / (den * 100n);
  // Per-minute locked rate in paisa (half-up)
  const ratePerMinBig = (pricePaisa * 2n + BigInt(packageMinutes)) / (BigInt(packageMinutes) * 2n);

  return {
    exactPaisa: Number(exactPaisaBig),
    roundedPkr: Number(roundedPkrBig),
    ratePerMinutePaisa: Number(ratePerMinBig),
  };
}

export function deriveSessionMetrics(session: GameSession, nowMillis: number): LiveSessionMetrics {
  const effectiveEnd = session.endTimeMillis ?? nowMillis;
  const wallMillis = Math.max(0, effectiveEnd - session.startTimeMillis);
  const activePauseMillis =
    session.status === 'paused' && session.pausedAtMillis !== null
      ? Math.max(0, effectiveEnd - session.pausedAtMillis)
      : 0;
  const totalPausedMillis = Math.max(0, session.totalPausedMillis + activePauseMillis);
  const billableMillis = Math.max(0, wallMillis - totalPausedMillis);

  const wallSeconds = Math.floor(wallMillis / 1000);
  const pausedSeconds = Math.floor(totalPausedMillis / 1000);
  const billableSeconds = Math.floor(billableMillis / 1000);

  const { exactPaisa, roundedPkr, ratePerMinutePaisa } = calculateProportionalBill(
    billableSeconds,
    session.packageMinutes,
    session.packagePriceSnapshot
  );

  const targetSeconds = Math.max(60, Math.floor(session.targetMinutes * 60));
  const progressPct = Math.min(100, (billableSeconds / targetSeconds) * 100);
  const isOvertime = billableSeconds > targetSeconds;
  const overtimeSeconds = Math.max(0, billableSeconds - targetSeconds);
  const remainingSeconds = Math.max(0, targetSeconds - billableSeconds);

  return {
    wallSeconds,
    pausedSeconds,
    billableSeconds,
    exactPaisa,
    roundedPkr,
    targetSeconds,
    progressPct,
    isOvertime,
    overtimeSeconds,
    remainingSeconds,
    ratePerMinutePaisa,
  };
}

export function formatCurrency(amount: number, prefix = 'Rs.'): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}${prefix} ${Math.abs(rounded).toLocaleString('en-PK')}`;
}

export function formatExactFromPaisa(paisa: number, prefix = 'Rs.'): string {
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paisa));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${prefix} ${whole.toLocaleString('en-PK')}.${frac}`;
}

export function formatDurationClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}

export function formatHours(totalSeconds: number): string {
  const hours = Math.max(0, totalSeconds) / 3600;
  return `${hours.toFixed(1)}h`;
}

export function toLocalDateKey(millis: number): string {
  const d = new Date(millis);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayDateKey(): string {
  return toLocalDateKey(Date.now());
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return toLocalDateKey(dt.getTime());
}

export function startOfDateKeyMillis(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime();
}

export function endOfDateKeyMillis(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999).getTime();
}

export function formatDateTime(millis: number): string {
  return new Date(millis).toLocaleString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatTimeOnly(millis: number): string {
  return new Date(millis).toLocaleTimeString('en-PK', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDateLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-PK', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatHourAMPM(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display}:00 ${suffix}`;
}

export function getSessionPayable(session: GameSession): number {
  if (session.finalPayable !== null) return Math.max(0, Math.round(session.finalPayable));
  if (session.roundedBillFinal !== null) {
    return Math.max(0, Math.round(session.roundedBillFinal - session.discount + session.extraCharge));
  }
  return deriveSessionMetrics(session, Date.now()).roundedPkr;
}

export function getSessionRemaining(session: GameSession): number {
  return Math.max(0, getSessionPayable(session) - Math.max(0, Math.round(session.paidAmount)));
}
