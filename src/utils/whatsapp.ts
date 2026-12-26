import type { AppSettings, GameSession } from '../types';
import {
  formatCurrency,
  formatDateLabel,
  formatDateTime,
  formatDurationShort,
  formatExactFromPaisa,
  formatHours,
  getSessionPayable,
  getSessionRemaining,
} from './billing';

/**
 * Normalize Pakistani phone numbers into international digits for wa.me links.
 * Examples:
 *  "0300-1234567" -> "923001234567"
 *  "3001234567"   -> "923001234567"
 *  "+92 300 1234567" -> "923001234567"
 *  "00923001234567"  -> "923001234567"
 */
export function normalizePakistaniPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0092') && digits.length === 14) {
    return digits.slice(2);
  }
  if (digits.startsWith('92') && digits.length === 12) {
    return digits;
  }
  if (digits.startsWith('0') && digits.length === 11) {
    return `92${digits.slice(1)}`;
  }
  if (digits.startsWith('3') && digits.length === 10) {
    return `92${digits}`;
  }
  // Allow other valid international lengths (10-15 digits) without stripping
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  return null;
}

export function buildWhatsAppUrl(phoneRaw: string, message: string): string | null {
  const normalized = normalizePakistaniPhone(phoneRaw);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function buildPaidReceiptMessage(session: GameSession, settings: AppSettings): string {
  const prefix = session.currencySnapshot || settings.currencyPrefix;
  const billableSec = session.billableSecondsFinal ?? 0;
  const pausedSec = session.pausedSecondsFinal ?? 0;
  const exactPaisa = session.exactBillPaisaFinal ?? 0;
  const payable = getSessionPayable(session);
  const lines = [
    `*${settings.clubName} — Payment Receipt*`,
    `--------------------------------`,
    `Customer: ${session.customerNameSnapshot}`,
    `Console: ${session.stationNameSnapshot} (${session.playerType} · ${session.packageMinutes}m rate)`,
    `Start: ${formatDateTime(session.startTimeMillis)}`,
    session.endTimeMillis ? `End: ${formatDateTime(session.endTimeMillis)}` : '',
    `Billable Time: ${formatDurationShort(billableSec)}`,
    pausedSec > 0 ? `Paused (Excluded): ${formatDurationShort(pausedSec)}` : '',
    `Exact Amount: ${formatExactFromPaisa(exactPaisa, prefix)}`,
    session.discount > 0 ? `Discount: -${formatCurrency(session.discount, prefix)}` : '',
    session.extraCharge > 0 ? `Extra Charge: +${formatCurrency(session.extraCharge, prefix)}` : '',
    `*Final Paid: ${formatCurrency(session.paidAmount, prefix)}*`,
    session.lastPaymentMethod ? `Method: ${session.lastPaymentMethod}` : '',
    session.paidAtMillis ? `Paid At: ${formatDateTime(session.paidAtMillis)}` : '',
    `--------------------------------`,
    `Total Payable: ${formatCurrency(payable, prefix)}`,
    `Thank you for playing at ${settings.clubName}!`,
  ];
  return lines.filter(Boolean).join('\n');
}

export function buildPendingReminderMessage(session: GameSession, settings: AppSettings): string {
  const prefix = session.currencySnapshot || settings.currencyPrefix;
  const remaining = getSessionRemaining(session);
  const billableSec = session.billableSecondsFinal ?? 0;
  const lines = [
    `Assalam-o-Alaikum ${session.customerNameSnapshot} bhai,`,
    ``,
    `${settings.clubName} se yaad dehani hai ke aap ka gaming bill pending hai:`,
    `Console: ${session.stationNameSnapshot} (${session.playerType})`,
    `Date: ${formatDateTime(session.startTimeMillis)}`,
    `Billable Time: ${formatDurationShort(billableSec)}`,
    `Baqi Raqam: *${formatCurrency(remaining, prefix)}*`,
    ``,
    `Meharbani farma kar jaldi payment clear kar dein. Shukriya!`,
    `— ${settings.clubName}`,
  ];
  return lines.join('\n');
}

export function buildDailyClosingMessage(data: {
  clubName: string;
  currencyPrefix: string;
  dateKey: string;
  completedSessions: number;
  totalGamingSeconds: number;
  cashReceived: number;
  easypaisaReceived: number;
  jazzCashReceived: number;
  otherReceived: number;
  totalReceived: number;
  totalExpenses: number;
  cashExpenses: number;
  expectedCashInGalla: number;
  netCashProfit: number;
  actualCashCounted: number | null;
}): string {
  const p = data.currencyPrefix;
  const lines = [
    `*${data.clubName} — Daily Closing (Galla)*`,
    `Date: ${formatDateLabel(data.dateKey)}`,
    `--------------------------------`,
    `Completed Sessions: ${data.completedSessions}`,
    `Gaming Hours: ${formatHours(data.totalGamingSeconds)}`,
    `Cash Received: ${formatCurrency(data.cashReceived, p)}`,
    `Easypaisa: ${formatCurrency(data.easypaisaReceived, p)}`,
    `JazzCash: ${formatCurrency(data.jazzCashReceived, p)}`,
    `Other: ${formatCurrency(data.otherReceived, p)}`,
    `Total Received: ${formatCurrency(data.totalReceived, p)}`,
    `Total Expenses: ${formatCurrency(data.totalExpenses, p)} (Cash: ${formatCurrency(data.cashExpenses, p)})`,
    `--------------------------------`,
    `*Expected Cash in Galla: ${formatCurrency(data.expectedCashInGalla, p)}*`,
    `*Net Cash Profit: ${formatCurrency(data.netCashProfit, p)}*`,
  ];
  if (data.actualCashCounted !== null) {
    const diff = data.actualCashCounted - data.expectedCashInGalla;
    const status =
      diff === 0
        ? 'Matched'
        : diff > 0
          ? `Extra (+${formatCurrency(diff, p)})`
          : `Short (${formatCurrency(diff, p)})`;
    lines.push(`Actual Cash Counted: ${formatCurrency(data.actualCashCounted, p)}`);
    lines.push(`Galla Status: ${status}`);
  }
  return lines.join('\n');
}

export function buildNextCustomerReminderMessage(params: {
  clubName: string;
  stationName: string;
  nextCustomerName: string;
  minutesLeft: number;
}): string {
  return [
    `Assalam-o-Alaikum ${params.nextCustomerName} bhai,`,
    ``,
    `${params.clubName} se inform kar rahay hain ke *${params.stationName}* takreeban *${params.minutesLeft} minute* mein free honay wala hai.`,
    `Meharbani farma kar apni baari ke liye tashreef le aayein. Shukriya!`,
    `— ${params.clubName}`,
  ].join('\n');
}

export function buildTenMinEndingMessage(params: {
  clubName: string;
  stationName: string;
  customerName: string;
  minutesLeft: number;
}): string {
  return [
    `Assalam-o-Alaikum ${params.customerName} bhai,`,
    ``,
    `${params.clubName} par aap ka *${params.stationName}* session takreeban *${params.minutesLeft} minute* mein khatam honay wala hai.`,
    `Agar extra time chahiye to counter par bata dein. Shukriya!`,
    `— ${params.clubName}`,
  ].join('\n');
}

export function buildBookingConfirmationMessage(params: {
  clubName: string;
  bookingId: string;
  stationName: string;
  customerName: string;
  dateLabel: string;
  timeRange: string;
  playerType: '1P' | '2P';
  durationMinutes: number;
  estimatedPrice: string;
  lang?: 'roman' | 'en';
}): string {
  const shortCode = params.bookingId.slice(0, 10).toUpperCase();
  if (params.lang === 'en') {
    return [
      `*${params.clubName} — Booking Confirmed!*`,
      `Booking ID: ${shortCode}`,
      `Name: ${params.customerName}`,
      `Console: ${params.stationName} (${params.playerType} · ${params.durationMinutes} min)`,
      `Date: ${params.dateLabel}`,
      `Time Slot: *${params.timeRange}*`,
      `Estimated Bill: ${params.estimatedPrice}`,
      ``,
      `Please arrive 5 minutes before your slot. Thank you!`,
    ].join('\n');
  }
  return [
    `*${params.clubName} — Booking Confirm Ho Gayi!*`,
    `Assalam-o-Alaikum ${params.customerName} bhai,`,
    `Aap ne *${params.stationName}* book kar liya hai:`,
    `Date: ${params.dateLabel}`,
    `Time: *${params.timeRange}* (${params.durationMinutes} min)`,
    `Players: ${params.playerType}`,
    `Estimated Bill: ${params.estimatedPrice}`,
    `Booking ID: ${shortCode}`,
    ``,
    `Meharbani farma kar time se 5 minute pehle tashreef le aayein. Shukriya!`,
  ].join('\n');
}

export function buildBookingGroupInviteMessage(params: {
  clubName: string;
  bookingUrl: string;
}): string {
  return [
    `*${params.clubName} — Live PS5 Booking & Pre-Booking*`,
    ``,
    `Neeche link khol kar check karein ke PS5 01 ya PS5 02 abhi khali hain ya booked — aur apna time slot pehle book kar lein!`,
    ``,
    `${params.bookingUrl}`,
    ``,
    `(Pehle aayein, pehle paayein! Booking ke baad slot khud lock ho jata hai.)`,
  ].join('\n');
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function shareTextNative(title: string, text: string): Promise<'shared' | 'unsupported'> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title, text });
      return 'shared';
    }
  } catch {
    // User cancelled or blocked
    return 'shared';
  }
  return 'unsupported';
}
