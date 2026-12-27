import type { GameSession } from '../types';

export interface ReminderPreferences {
  sessionAlerts: boolean;
  bookingAlerts: boolean;
  pendingAlerts: boolean;
  gallaAlerts: boolean;
  backupAlerts: boolean;
}

export const DEFAULT_REMINDER_PREFS: ReminderPreferences = {
  sessionAlerts: true,
  bookingAlerts: true,
  pendingAlerts: true,
  gallaAlerts: true,
  backupAlerts: true,
};

const PREFS_STORAGE_KEY = 'ac_reminder_prefs_v1';

export function loadReminderPrefs(): ReminderPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REMINDER_PREFS };
    const parsed = JSON.parse(raw) as Partial<ReminderPreferences>;
    return {
      sessionAlerts: parsed.sessionAlerts ?? true,
      bookingAlerts: parsed.bookingAlerts ?? true,
      pendingAlerts: parsed.pendingAlerts ?? true,
      gallaAlerts: parsed.gallaAlerts ?? true,
      backupAlerts: parsed.backupAlerts ?? true,
    };
  } catch {
    return { ...DEFAULT_REMINDER_PREFS };
  }
}

export function saveReminderPrefs(next: ReminderPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('ac-reminder-prefs-changed', { detail: next }));
  } catch {
    // Ignore storage errors
  }
}

export function isNotificationSupported(): boolean {
  try {
    return typeof window !== 'undefined' && 'Notification' in window;
  } catch {
    return false;
  }
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isNotificationSupported()) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      void registerPeriodicBackgroundSync();
    }
    return result;
  } catch {
    return 'denied';
  }
}

// ---------- Service Worker Notification Bridge ----------

export interface SwScheduledTimerPayload {
  id: string;
  sessionId: string;
  kind: '10m' | 'done';
  stationName: string;
  customerName: string;
  targetMinutes: number;
  fireAtMillis: number;
}

export interface SwAlertConfigPayload {
  ownerAlertsActive: boolean;
  notificationsEnabled: boolean;
  sessionAlerts: boolean;
  bookingAlerts: boolean;
  authorizedKeyId: string | null;
}

async function postMessageToSw(message: unknown): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(message);
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    reg.active?.postMessage(message);
  } catch {
    // Ignore when SW is unavailable
  }
}

export function syncSwAlertConfig(config: SwAlertConfigPayload): void {
  void postMessageToSw({ type: 'SET_ALERT_CONFIG', config });
}

export function syncSwSessionTimers(sessions: GameSession[]): void {
  const timers: SwScheduledTimerPayload[] = [];

  for (const s of sessions) {
    if (s.status !== 'running' || s.targetMinutes <= 0) continue;
    const endAtMillis = Math.round(
      s.startTimeMillis + s.totalPausedMillis + s.targetMinutes * 60_000
    );

    if (!s.notifiedTenMin && s.targetMinutes > 10) {
      const tenMinAt = endAtMillis - 10 * 60_000;
      if (tenMinAt > Date.now() - 120_000) {
        timers.push({
          id: `10m:${s.id}`,
          sessionId: s.id,
          kind: '10m',
          stationName: s.stationNameSnapshot,
          customerName: s.customerNameSnapshot,
          targetMinutes: s.targetMinutes,
          fireAtMillis: tenMinAt,
        });
      }
    }

    if (!s.notifiedTarget) {
      timers.push({
        id: `done:${s.id}`,
        sessionId: s.id,
        kind: 'done',
        stationName: s.stationNameSnapshot,
        customerName: s.customerNameSnapshot,
        targetMinutes: s.targetMinutes,
        fireAtMillis: endAtMillis,
      });
    }
  }

  void postMessageToSw({ type: 'SYNC_SESSION_TIMERS', timers });
}

export function markSwBookingsSeen(ids: string[]): void {
  if (ids.length === 0) return;
  void postMessageToSw({ type: 'MARK_BOOKINGS_SEEN', ids });
}

export function triggerSwAlertSweepNow(): void {
  void postMessageToSw({ type: 'CHECK_ALERTS_NOW' });
}

export async function registerPeriodicBackgroundSync(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const regExt = reg as ServiceWorkerRegistration & {
      periodicSync?: { register: (tag: string, options: { minInterval: number }) => Promise<void> };
      sync?: { register: (tag: string) => Promise<void> };
    };
    let registered = false;
    if (regExt.periodicSync) {
      try {
        await regExt.periodicSync.register('ac-check-alerts', { minInterval: 60_000 });
        registered = true;
      } catch {
        // Browser may restrict periodicSync until PWA is installed / engaged
      }
    }
    if (regExt.sync) {
      try {
        await regExt.sync.register('ac-check-alerts');
        registered = true;
      } catch {
        // Ignore
      }
    }
    return registered;
  } catch {
    return false;
  }
}

export async function sendLocalNotification(
  title: string,
  body: string,
  tag?: string,
  page: 'dashboard' | 'bookings' = 'dashboard'
): Promise<void> {
  if (!isNotificationSupported()) return;
  try {
    if (Notification.permission !== 'granted') return;

    const options = {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag,
      renotify: true,
      requireInteraction: true,
      vibrate: [280, 110, 280, 110, 380],
      data: { url: `/?page=${page}`, page },
    };

    // Prefer ServiceWorkerRegistration.showNotification so Android Chrome & background PWA alerts work
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.showNotification(title, options as NotificationOptions);
          return;
        }
      } catch {
        // Fall through to window Notification fallback
      }
    }

    new Notification(title, options);
  } catch {
    // Silently ignore on restricted browser contexts
  }
}

// ---------- Synthesized Notification Bell 🔔 Audio + Haptics ----------

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockAttached = false;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockNotificationAudio(): void {
  if (typeof window === 'undefined' || audioUnlockAttached) return;
  audioUnlockAttached = true;

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function triggerSingleBellStrike(ctx: AudioContext, startAt: number, baseFreq: number, duration: number, volume = 0.22): void {
  // Metallic bell partials (fundamental + octave + 2.756 overtone)
  const partials = [
    { ratio: 1, amp: 1.0, dec: duration },
    { ratio: 2.0, amp: 0.45, dec: duration * 0.72 },
    { ratio: 2.756, amp: 0.24, dec: duration * 0.5 },
  ];

  for (const p of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * p.ratio, startAt);

    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume * p.amp), startAt + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + p.dec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startAt);
    osc.stop(startAt + p.dec + 0.03);
  }
}

export type BellRingKind = 'session-done' | 'session-10m' | 'booking' | 'test';

export function playBellRing(kind: BellRingKind = 'session-done'): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(
        kind === 'session-done'
          ? [300, 120, 300, 120, 450]
          : kind === 'booking'
            ? [220, 90, 220, 90, 340]
            : [180, 90, 180]
      );
    }
  } catch {
    // Ignore vibration errors
  }

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime + 0.02;

    if (kind === 'session-done' || kind === 'test') {
      // Unmistakable double-ring shop bell (Ding-Ding ... Ding-Ding)
      triggerSingleBellStrike(ctx, now, 1174.66, 0.55, 0.24); // D6
      triggerSingleBellStrike(ctx, now + 0.22, 1567.98, 0.65, 0.26); // G6
      triggerSingleBellStrike(ctx, now + 0.65, 1174.66, 0.55, 0.24); // D6
      triggerSingleBellStrike(ctx, now + 0.87, 1567.98, 0.8, 0.26); // G6
    } else if (kind === 'booking') {
      // Bright triple-chime booking doorbell
      triggerSingleBellStrike(ctx, now, 1046.5, 0.45, 0.22); // C6
      triggerSingleBellStrike(ctx, now + 0.17, 1318.51, 0.5, 0.24); // E6
      triggerSingleBellStrike(ctx, now + 0.34, 1567.98, 0.75, 0.26); // G6
    } else {
      // 10-min gentle two-ding reminder
      triggerSingleBellStrike(ctx, now, 987.77, 0.45, 0.18); // B5
      triggerSingleBellStrike(ctx, now + 0.22, 1318.51, 0.55, 0.2); // E6
    }
  } catch {
    // Audio blocked before user gesture
  }
}

export function playReminderChime(tone: 'warning' | 'booking' = 'warning'): void {
  playBellRing(tone === 'booking' ? 'booking' : 'session-10m');
}

export async function testBellAndNotification(): Promise<void> {
  playBellRing('test');
  await sendLocalNotification(
    'Abdullah Console — Test Bell 🔔',
    'Alerts ON hain! Time poora hone aur nayi booking par isi tarah notification aaye gi.',
    'ac-test-bell',
    'dashboard'
  );
}

// ---------- Calendar (.ics) Helper for Customers ----------

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function formatIcsLocalDateTime(dateKey: string, totalMinutes: number): string {
  const [y, m, d] = dateKey.split('-');
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${y}${m}${d}T${pad(hrs)}${pad(mins)}00`;
}

export function getBookingStartMillis(dateKey: string, startMinutes: number): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const hrs = Math.floor(startMinutes / 60);
  const mins = startMinutes % 60;
  return new Date(y, (m || 1) - 1, d || 1, hrs, mins, 0, 0).getTime();
}

export function downloadBookingCalendarIcs(input: {
  bookingId: string;
  clubName: string;
  stationName: string;
  customerName: string;
  dateKey: string;
  startMinutes: number;
  endMinutes: number;
  estimatedPriceText: string;
  playerType: string;
  reminderMinutesBefore?: number;
}): void {
  const reminderMins = input.reminderMinutesBefore ?? 15;
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const dtStart = formatIcsLocalDateTime(input.dateKey, input.startMinutes);
  const dtEnd = formatIcsLocalDateTime(input.dateKey, input.endMinutes);
  const summary = escapeIcsText(`${input.clubName} — ${input.stationName} Booking`);
  const description = escapeIcsText(
    `Booking ID: ${input.bookingId.slice(0, 10).toUpperCase()}\n` +
      `Name: ${input.customerName}\n` +
      `Console: ${input.stationName} (${input.playerType})\n` +
      `Estimated Bill: ${input.estimatedPriceText}\n` +
      `Time se 5 minute pehle tashreef le aayein.`
  );
  const alarmDesc = escapeIcsText(
    `${input.stationName} booking ${reminderMins} min mein shuru hone wali hai (${input.clubName})`
  );

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Abdullah Console//PS5 Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${input.bookingId}@abdullah-console`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `LOCATION:${escapeIcsText(input.clubName)}`,
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    `TRIGGER:-PT${reminderMins}M`,
    'ACTION:DISPLAY',
    `DESCRIPTION:${alarmDesc}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `abdullah-console-${input.dateKey}-${input.stationName.replace(/\s+/g, '-').toLowerCase()}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
